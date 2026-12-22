import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import GoalsPage from "./GoalsPage";
import * as api from "../../api/goals";
import { fetchCategories } from "../../api/tasks";

vi.mock("../../api/goals", () => ({
  fetchGoals: vi.fn(),
  createGoal: vi.fn(),
  updateGoal: vi.fn(),
  deleteGoal: vi.fn(),
  createGoalStage: vi.fn(),
  updateGoalStage: vi.fn(),
  deleteGoalStage: vi.fn(),
  toggleGoalFocus: vi.fn(),
}));
vi.mock("../../api/tasks", () => ({ fetchCategories: vi.fn() }));
vi.mock("../../components/categories/CategoryManagerModal", () => ({ default: () => null }));

let container;
let root;

// Маленький «сервер»: ручки меняют goals так же, как бэкенд.
let goals;
let nextStageId;

const makeGoal = (overrides = {}) => ({
  id: 1, title: "Цель", description: null, color: "#7ECF8A", category_key: null, status: "active",
  goal_type: "one_time", target_date: "2099-01-01", repeat_unit: null, has_stages: false,
  schedule_mode: null, stages: [], ...overrides,
});
const stored = (id) => goals.find((goal) => goal.id === id);
const copy = (value) => structuredClone(value);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("alert", vi.fn());
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  goals = [];
  nextStageId = 100;
  fetchCategories.mockResolvedValue([]);
  api.fetchGoals.mockImplementation(async () => copy(goals));
  api.createGoal.mockImplementation(async (body) => {
    const goal = { ...body, id: goals.length + 1, stages: [] };
    goals.push(goal);
    return copy(goal);
  });
  api.updateGoal.mockImplementation(async (id, body) => copy(Object.assign(stored(id), body)));
  api.createGoalStage.mockImplementation(async (id, body) => {
    stored(id).stages.push({ ...body, id: nextStageId++ });
    return copy(stored(id));
  });
  api.updateGoalStage.mockImplementation(async (id, stageId, body) => {
    Object.assign(stored(id).stages.find((stage) => stage.id === stageId), body);
    return copy(stored(id));
  });
  api.deleteGoalStage.mockImplementation(async (id, stageId) => {
    stored(id).stages = stored(id).stages.filter((stage) => stage.id !== stageId);
    return copy(stored(id));
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const q = (selector) => container.querySelector(selector);
const render = () => act(async () => root.render(<MemoryRouter><GoalsPage /></MemoryRouter>));
const click = (selector) => act(async () => q(selector).click());
const submit = () => act(async () => q(".goal-create-modal form").requestSubmit());

it("keeps the category when a goal is edited or marked done", async () => {
  goals = [makeGoal({ category_key: "study" })];
  await render();
  await click('[title="Редактировать цель"]');
  await submit();
  expect(api.updateGoal).toHaveBeenLastCalledWith(1, expect.objectContaining({ category_key: "study" }));

  await click('[title="Отметить завершённой"]');
  expect(api.updateGoal).toHaveBeenLastCalledWith(1, expect.objectContaining({ status: "done", category_key: "study" }));
});
