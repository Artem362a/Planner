import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DayPlanFull from "./DayPlanFull";
import * as api from "../../../api/tasks";

vi.mock("../../../api/tasks", async (importOriginal) =>
  Object.fromEntries(Object.keys(await importOriginal()).map((name) => [name, vi.fn()]))
);
vi.mock("../../goals/DayGoalsPanel", () => ({ default: () => null }));

const DAY = "2026-10-09";
const NEXT = "2026-10-10";
let root, container, stored;

const render = (day = DAY) =>
  act(async () => root.render(<DayPlanFull selectedDate={new Date(`${day}T00:00:00`)} />));
const input = () => container.querySelector('.day-start-bar input[type="time"]');
const taskTime = () => container.querySelector(".day-task-time").textContent;
const button = (name) =>
  [...container.querySelectorAll("button")].find((element) => element.textContent.trim() === name);
const click = (element) => act(async () => element.click());
const type = (value) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
const blur = () =>
  act(async () => { input().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
const wait = (ms = 3000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.values(api).forEach((mock) => mock.mockReset());
  stored = { [DAY]: "06:00", [NEXT]: "09:00" };
  api.fetchDayTasks.mockResolvedValue([
    { id: 1, title: "Работа", status: 0, duration_min: 60, priority: "high", subtasks: [], order_index: 0 },
  ]);
  api.fetchDaySettings.mockImplementation(async (day) => ({ start_time: stored[day] }));
  api.saveDaySettings.mockImplementation(async (day, value) => { stored[day] = value; });
  api.fetchDayNote.mockResolvedValue({ text: "" });
  api.fetchCategories.mockResolvedValue([]);
  api.fetchDayTemplates.mockResolvedValue([
    { id: 5, name: "Шаблон", color: "#9B7BE8", day_start: "08:00", tasks: [{ title: "Из шаблона", duration_min: 60 }] },
  ]);
  api.updateDayTemplate.mockImplementation(async (id, body) => ({ id, ...body }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await render();
  await click(button("Список"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("does not save an empty time and shows the last one again on blur", async () => {
  await type("");
  expect(taskTime()).toBe("06:00–07:00");
  expect(input().value).toBe("");
  await blur();
  await wait();
  expect(input().value).toBe("06:00");
  expect(api.saveDaySettings).not.toHaveBeenCalled();
});

it("saves only the final time while the task times follow the input", async () => {
  await type("01:00");
  await type("12:00");
  expect(taskTime()).toBe("12:00–13:00");
  await wait();
  expect(api.saveDaySettings.mock.calls).toEqual([[DAY, "12:00"]]);
});

it("stores the last time even when an earlier request is slower", async () => {
  let delay = 2000;
  api.saveDaySettings.mockImplementation((day, value) => {
    const time = delay;
    delay = 10;
    return new Promise((done) => setTimeout(() => { stored[day] = value; done(); }, time));
  });
  await type("01:00");
  await blur();
  await type("12:00");
  await blur();
  await wait();
  expect(stored[DAY]).toBe("12:00");
  expect(input().value).toBe("12:00");
});

it("restores the saved time and says why when the server rejects the new one", async () => {
  api.saveDaySettings.mockRejectedValue(new Error("План не может продолжаться более 48 часов"));
  await type("12:00");
  await wait();
  expect(input().value).toBe("06:00");
  expect(taskTime()).toBe("06:00–07:00");
  expect(container.querySelector('[role="alert"]').textContent).toContain("более 48 часов");
});

it("saves the typed time to its own day when the day is switched right away", async () => {
  await type("12:00");
  await render(NEXT);
  await wait();
  expect(api.saveDaySettings.mock.calls).toEqual([[DAY, "12:00"]]);
  expect(input().value).toBe("09:00");
  await render(DAY);
  expect(input().value).toBe("12:00");
});

it("does not show the previous day's time while the new day is loading", async () => {
  await type("12:00");
  api.fetchDaySettings.mockReturnValue(new Promise(() => {}));
  await render(NEXT);
  await wait();
  expect(stored[DAY]).toBe("12:00");
  expect(input().value).toBe("06:00");
});

it("changes the day start of a template without touching the real day", async () => {
  await click(button("Применить шаблон"));
  await click(container.querySelector(".template-edit-btn"));
  expect(input().value).toBe("08:00");
  await type("10:00");
  await wait();
  expect(api.saveDaySettings).not.toHaveBeenCalled();
  await click(button("Сохранить шаблон"));
  expect(api.updateDayTemplate.mock.calls[0][1].day_start).toBe("10:00");
  expect(input().value).toBe("06:00");
});
