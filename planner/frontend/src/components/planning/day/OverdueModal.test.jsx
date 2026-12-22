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
