import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WeekPlan from "./week_plan";
import { fetchCategories, fetchImportantWeekTasks } from "../../../api/tasks";

vi.mock("../../../api/tasks", () => ({
  fetchCategories: vi.fn(),
  fetchImportantWeekTasks: vi.fn(),
}));

let root, container;
const weekTask = (id, name, date) => ({ id, name, start_date: date, end_date: date, task_type: "normal" });
const render = (date) =>
  act(async () => root.render(<WeekPlan selectedDate={new Date(`${date}T00:00:00`)} />));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchCategories.mockReset().mockResolvedValue([]);
  fetchImportantWeekTasks.mockReset();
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

it("ignores tasks of the previous week arriving last", async () => {
  const resolvers = {};
  fetchImportantWeekTasks.mockImplementation((week) => new Promise((resolve) => { resolvers[week] = resolve; }));
  await render("2026-10-07");
  await render("2026-10-14");
  await act(async () => resolvers["2026-10-05"]([weekTask(1, "Неделя А", "2026-10-06")]));
  expect(container.textContent).toContain("Загрузка");
  await act(async () => resolvers["2026-10-12"]([weekTask(2, "Неделя Б", "2026-10-13")]));
  expect(container.textContent).toContain("Неделя Б");
  expect(container.textContent).not.toContain("Неделя А");
});

it("reports a failed load instead of an empty week and retries", async () => {
  fetchImportantWeekTasks.mockRejectedValue(new Error("502"));
  await render("2026-10-07");
  expect(container.textContent).not.toContain("Нет невыполненных задач");
  const notice = container.querySelector('[role="alert"]');
  expect(notice.textContent).toContain("Не удалось загрузить задачи");
  fetchImportantWeekTasks.mockResolvedValue([weekTask(1, "Отчёт", "2026-10-06")]);
  await act(async () => notice.querySelector("button").click());
  expect(container.textContent).toContain("Отчёт");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
