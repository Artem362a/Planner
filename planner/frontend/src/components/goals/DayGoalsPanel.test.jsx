import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DayGoalsPanel from "./DayGoalsPanel";
import { createGoal, fetchGoals, fetchGoalsForDay, toggleGoalDayItem } from "../../api/goals";

vi.mock("../../api/goals", () => ({
  createGoal: vi.fn(),
  fetchGoals: vi.fn(),
  fetchGoalsForDay: vi.fn(),
  toggleGoalDayItem: vi.fn(),
}));

let container;
let root;

const makeGoal = (id, title, overrides = {}) => ({
  id, title, goal_type: "recurring", repeat_unit: "day", status: "active", stages: [], ...overrides,
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  localStorage.clear();
  fetchGoals.mockResolvedValue([]);
  fetchGoalsForDay.mockResolvedValue([]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const q = (selector) => container.querySelector(selector);
const render = (day) => act(async () => root.render(<MemoryRouter><DayGoalsPanel selectedDay={day} /></MemoryRouter>));
const click = (element) => act(async () => element.click());
const typeQuickGoal = async (title) => {
  await click(q(".day-goals-add-btn"));
  const input = q(".day-goals-quick-form input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, title);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const submitQuickGoal = () => act(async () => q(".day-goals-quick-form").requestSubmit());

it("ignores goals of the previous day arriving last", async () => {
  const finish = {};
  fetchGoalsForDay.mockImplementation((day) => new Promise((resolve) => { finish[day] = resolve; }));
  await render("2026-10-09");
  await render("2026-10-10");
  await act(async () => finish["2026-10-10"]([makeGoal(2, "Цель Б")]));
  await act(async () => finish["2026-10-09"]([makeGoal(1, "Цель А")]));
  expect(container.textContent).toContain("Цель Б");
  expect(container.textContent).not.toContain("Цель А");
});

it("ignores upcoming goals requested for the previous day", async () => {
  const finish = [];
  fetchGoals.mockImplementation(() => new Promise((resolve) => finish.push(resolve)));
  await render("2026-10-09");
  await render("2026-10-10");
  await act(async () => finish[1]([makeGoal(2, "Цель Б")]));
  await act(async () => finish[0]([makeGoal(1, "Цель А")]));
  expect(container.textContent).toContain("Цель Б");
  expect(container.textContent).not.toContain("Цель А");
});

it("does not mark a goal on the new day by an answer for the previous one", async () => {
  let finishToggle;
  fetchGoalsForDay.mockResolvedValue([makeGoal(1, "Зарядка", { day_done: false })]);
  toggleGoalDayItem.mockImplementation(() => new Promise((resolve) => { finishToggle = resolve; }));
  await render("2026-10-09");
  await click(q(".day-goals-card input"));
  await render("2026-10-10");
  await act(async () => finishToggle(makeGoal(1, "Зарядка", { day_done: true })));
  expect(q(".day-goals-card input").checked).toBe(false);
});

it("does not show a quick goal of the previous day", async () => {
  let finishCreate;
  createGoal.mockImplementation((body) => new Promise((resolve) => {
    finishCreate = () => resolve({ ...body, id: 3, stages: [] });
  }));
  await render("2026-10-09");
  await typeQuickGoal("Разовая");
  await submitQuickGoal();
  await render("2026-10-10");
  await act(async () => finishCreate());
  expect(container.textContent).not.toContain("Разовая");
});

it("does not show a failed load as a day without goals", async () => {
  fetchGoalsForDay.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await render("2026-10-09");
  expect(container.textContent).not.toContain("Целей пока нет");
  expect(q('[role="alert"]').textContent).toContain("Не удалось загрузить цели");

  fetchGoalsForDay.mockResolvedValue([makeGoal(1, "Зарядка")]);
  await click(q('[role="alert"] button'));
  expect(container.textContent).toContain("Зарядка");
  expect(q('[role="alert"]')).toBeNull();
});

it("reports a failed quick goal and keeps its title", async () => {
  createGoal.mockRejectedValue(new TypeError("Failed to fetch"));
  await render("2026-10-09");
  await typeQuickGoal("Разовая");
  await submitQuickGoal();
  expect(q('[role="alert"]').textContent).toBe("Не удалось добавить цель");
  expect(q(".day-goals-quick-form input").value).toBe("Разовая");
});

it("reports a failed mark only on the day it belongs to", async () => {
  fetchGoalsForDay.mockResolvedValue([makeGoal(1, "Зарядка")]);
  toggleGoalDayItem.mockRejectedValue(new TypeError("Failed to fetch"));
  await render("2026-10-09");
  await click(q(".day-goals-card input"));
  expect(q('[role="alert"]').textContent).toBe("Не удалось сохранить отметку");
  await render("2026-10-10");
  expect(q('[role="alert"]')).toBeNull();
});

it("creates one quick goal on a double submit", async () => {
  createGoal.mockImplementation(() => new Promise(() => {}));
  await render("2026-10-09");
  await typeQuickGoal("Разовая");
  await submitQuickGoal();
  await submitQuickGoal();
  expect(createGoal).toHaveBeenCalledTimes(1);
  expect(q(".day-goals-quick-form button").disabled).toBe(true);
});
