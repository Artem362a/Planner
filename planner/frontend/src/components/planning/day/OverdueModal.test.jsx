import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import OverdueModal from "./OverdueModal";
import * as api from "../../../api/tasks";

vi.mock("../../../api/tasks", () => ({
  carryOverUnfinished: vi.fn(),
  dismissOverdueTask: vi.fn(),
  fetchCategories: vi.fn(),
  fetchDayTasks: vi.fn(),
  fetchOverdueTasks: vi.fn(),
  rescheduleTask: vi.fn(),
}));

let root, container;
const overdue = (id, title) => ({ id, title, status: 0, priority: "medium", day: "2026-10-01" });
const render = () => act(async () => root.render(<OverdueModal onClose={() => {}} />));
const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? "";
const button = (name) =>
  [...container.querySelectorAll("button")].find((element) => element.textContent.trim() === name);
const click = (element) => act(async () => element.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.values(api).forEach((mock) => mock.mockReset());
  api.fetchOverdueTasks.mockResolvedValue([]);
  api.fetchDayTasks.mockResolvedValue([]);
  api.fetchCategories.mockResolvedValue([]);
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

it("does not claim everything is sorted out when loading failed", async () => {
  api.fetchOverdueTasks.mockRejectedValueOnce(new Error("502"));
  api.fetchDayTasks.mockResolvedValue([overdue(2, "Сегодняшняя")]);
  await render();
  expect(container.textContent).not.toContain("Всё разобрано");
  expect(container.textContent).toContain("Сегодняшняя");
  expect(alertText()).toContain("Не удалось загрузить задачи");
  api.fetchOverdueTasks.mockResolvedValue([overdue(1, "Старая")]);
  await click(button("Повторить"));
  expect(container.textContent).toContain("Старая");
  expect(alertText()).toBe("");
});

it("keeps a task and says why when ignoring or moving it fails", async () => {
  api.fetchOverdueTasks.mockResolvedValue([overdue(1, "Старая")]);
  api.dismissOverdueTask.mockRejectedValue(new Error("Failed to fetch"));
  api.rescheduleTask.mockRejectedValue(new Error("Failed to fetch"));
  await render();
  await click(button("Игнорировать"));
  expect(alertText()).toContain("Не удалось скрыть задачу");
  await click(button("Перенести"));
  await click(button("+1 день"));
  expect(alertText()).toContain("Не удалось перенести задачу");
  expect(container.textContent).toContain("Старая");
});

it("removes only the ignored tasks when ignoring all fails halfway", async () => {
  api.fetchOverdueTasks.mockResolvedValue([overdue(1, "Первая"), overdue(2, "Вторая")]);
  api.dismissOverdueTask.mockImplementation(async (id) => {
    if (id === 2) throw new Error("Failed to fetch");
  });
  await render();
  await click(button("Игнорировать все"));
  expect(container.textContent).not.toContain("Первая");
  expect(container.textContent).toContain("Вторая");
  expect(alertText()).toContain("Не удалось скрыть");
});

it("keeps today's tasks when moving them to tomorrow fails", async () => {
  api.fetchDayTasks.mockResolvedValue([overdue(1, "Первая"), overdue(2, "Вторая")]);
  api.carryOverUnfinished.mockRejectedValue(new Error("Failed to fetch"));
  await render();
  await click(button("Все на завтра"));
  expect(container.textContent).toContain("Первая");
  expect(alertText()).toContain("Не удалось перенести задачи");
});
