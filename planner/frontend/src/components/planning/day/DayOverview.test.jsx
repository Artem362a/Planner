import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DayOverview from "./DayOverview";
import * as api from "../../../api/tasks";

vi.mock("../../../api/tasks", () => ({
  fetchDayTasks: vi.fn(),
  fetchCategories: vi.fn(),
  fetchDaySettings: vi.fn(),
  updateDayTask: vi.fn(),
}));

const DAY = "2026-10-09";
const NEXT = "2026-10-10";
let root, container;
const task = (id, title, over) => ({
  id, title, status: 0, duration_min: 60, priority: "medium", subtasks: [], order_index: 0, ...over,
});
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const render = (day = DAY) => act(async () => root.render(<DayOverview selectedDay={day} />));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.values(api).forEach((mock) => mock.mockReset());
  api.fetchDayTasks.mockResolvedValue([task(1, "Работа")]);
  api.fetchCategories.mockResolvedValue([]);
  api.fetchDaySettings.mockResolvedValue({ start_time: "06:00" });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("ignores the day start of the previous day arriving last", async () => {
  const settings = { [DAY]: deferred(), [NEXT]: deferred() };
  api.fetchDaySettings.mockImplementation((day) => settings[day].promise);
  await render(DAY);
  await render(NEXT);
  await act(async () => settings[NEXT].resolve({ start_time: "09:00" }));
  await act(async () => settings[DAY].resolve({ start_time: "07:00" }));
  expect(container.querySelector(".day-overview-timeline-meta-time").textContent).toContain("09:00");
});

it("keeps both quick subtask ticks and undoes a failed one", async () => {
  let row = task(1, "Работа", { subtasks: ["A", "B", "C"].map((title, id) => ({ id, title, done: false })) });
  const gates = [];
  api.fetchDayTasks.mockImplementation(async () => [row]);
  api.updateDayTask.mockImplementation(async (_day, _id, body) => {
    const gate = deferred();
    gates.push(gate);
    await gate.promise;
    row = { ...row, status: body.status, subtasks: body.subtasks };
    return row;
  });
  const boxes = () => [...container.querySelectorAll('.subtask-item input[type="checkbox"]')];
  await render();
  await act(async () => container.querySelector(".day-timeline-subtask-badge").click());
  for (const index of [0, 1, 2]) await act(async () => boxes()[index].click());
  await act(async () => gates.shift().resolve());
  await act(async () => gates.shift().reject(new Error("502")));
  await act(async () => gates.shift().resolve());
  expect(row.subtasks.map((subtask) => subtask.done)).toEqual([true, false, true]);
  expect(boxes().map((box) => box.checked)).toEqual([true, false, true]);
  expect(row.status).toBe(0);
  expect(container.querySelector('[role="alert"]').textContent).toContain("Не удалось сохранить");
});

it("reports a failed load instead of an empty day and retries", async () => {
  await render(DAY);
  api.fetchDayTasks.mockRejectedValue(new Error("502"));
  await render(NEXT);
  expect(container.textContent).not.toContain("Работа");
  expect(container.textContent).not.toContain("Сегодня нет задач");
  const notice = container.querySelector('[role="alert"]');
  expect(notice.textContent).toContain("Не удалось загрузить задачи");
  api.fetchDayTasks.mockResolvedValue([task(2, "Отдых")]);
  await act(async () => notice.querySelector("button").click());
  expect(container.textContent).toContain("Отдых");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("shows only the timeline when the switch is hidden in the settings", async () => {
  await render();
  // Настройка может примениться, когда уже открыто «Важное».
  await act(async () => container.querySelector(".day-overview-mode button:last-child").click());
  expect(container.querySelector(".day-overview-timeline-meta-time")).toBeNull();
  await act(async () => root.render(<DayOverview selectedDay={DAY} hideTabs />));
  expect(container.querySelector(".day-overview-mode")).toBeNull();
  expect(container.querySelector(".day-overview-timeline-meta-time")).not.toBeNull();
});

it("names the checkbox and the subtask toggle of an important task", async () => {
  api.fetchDayTasks.mockResolvedValue([
    task(1, "Работа", { priority: "high", subtasks: [{ id: 5, title: "Письмо", done: false }] }),
  ]);
  await render();
  await act(async () =>
    [...container.querySelectorAll("button")].find((element) => element.textContent.trim() === "Важное").click()
  );
  expect(container.querySelector(".important-checkbox input").getAttribute("aria-label")).toBe("Выполнить задачу: Работа");
  const toggle = container.querySelector(".important-toggle-icon");
  expect(toggle.getAttribute("aria-label")).toBe("Подзадачи: Работа");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
});
