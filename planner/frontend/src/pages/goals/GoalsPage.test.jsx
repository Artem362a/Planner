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
const makeStage = (id) => ({ id, title: `Этап ${id}`, done: false, planned_date: null, order_index: id });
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
const alertText = (scope = "") => q(`${scope} [role="alert"]`)?.textContent;
const setValue = (element, value) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
});
const addStage = async (title) => {
  const input = q('.goal-timeline-add input[type="text"]');
  await setValue(input, title);
  await click(".goal-timeline-add-btn");
};
const failOnce = (mock, matches) => {
  const original = mock.getMockImplementation();
  let failed = false;
  mock.mockImplementation(async (...args) => {
    if (!failed && matches(...args)) {
      failed = true;
      throw new Error("Нет связи");
    }
    return original(...args);
  });
};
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

it("keeps the form open after a stage failure and finishes only the rest on retry", async () => {
  goals = [makeGoal({ has_stages: true, schedule_mode: "manual", stages: [makeStage(1), makeStage(2), makeStage(3)] })];
  await render();
  await click('[title="Редактировать цель"]');
  await click('[title="Удалить этап"]');
  await setValue(q(".goal-timeline-title"), "Второй");
  await addStage("Новый");
  failOnce(api.updateGoalStage, (_goalId, stageId) => stageId === 2);
  await submit();
  expect(alertText(".goal-create-modal")).toBe("Сохранились не все этапы. Нет связи");
  expect(stored(1).stages.map((stage) => stage.title)).toEqual(["Этап 2", "Этап 3", "Новый"]);
  expect(q(".goal-timeline-title").value).toBe("Второй");

  await submit();
  expect(q(".goal-create-modal")).toBeNull();
  expect(stored(1).stages.map((stage) => stage.title)).toEqual(["Второй", "Этап 3", "Новый"]);
  expect(api.deleteGoalStage).toHaveBeenCalledTimes(1);
  expect(api.createGoalStage).toHaveBeenCalledTimes(1);
});

it("saves the goal when a removed stage is already deleted elsewhere", async () => {
  goals = [makeGoal({ has_stages: true, schedule_mode: "manual", stages: [makeStage(1), makeStage(2)] })];
  await render();
  await click('[title="Редактировать цель"]');
  await click('[title="Удалить этап"]');
  stored(1).stages.shift();
  api.deleteGoalStage.mockRejectedValue(Object.assign(new Error("Stage not found"), { status: 404 }));
  await submit();
  expect(q(".goal-create-modal")).toBeNull();
  expect(stored(1).stages.map((stage) => stage.id)).toEqual([2]);
});

it.each([
  ["focus", "toggleGoalFocus", '[title="В фокус"]', "Не удалось изменить фокус цели"],
  ["done", "updateGoal", '[title="Отметить завершённой"]', "Не удалось изменить статус цели"],
  ["delete", "deleteGoal", '[title="Удалить цель"]', "Не удалось удалить цель"],
])("shows a failed %s action", async (_name, method, selector, message) => {
  goals = [makeGoal()];
  api[method].mockRejectedValue(new TypeError("Failed to fetch"));
  await render();
  await click(selector);
  expect(alertText()).toBe(message);
  expect(container.textContent).toContain("В процессе");
});

it("does not create a second goal when a stage fails and the user retries", async () => {
  await render();
  await click(".goals-fab-mobile");
  await setValue(q('input[name="title"]'), "Диплом");
  await setValue(q('input[name="target_date"]'), "2099-05-01");
  await click(".goal-type-chip:last-child");
  await addStage("Этап 1");
  await addStage("Этап 2");
  failOnce(api.createGoalStage, (_goalId, body) => body.title === "Этап 1");
  await submit();
  expect(alertText(".goal-create-modal")).toBe("Цель создана, но сохранились не все этапы. Нет связи");
  expect(container.querySelectorAll(".goal-card")).toHaveLength(1);

  await submit();
  expect(q(".goal-create-modal")).toBeNull();
  expect(goals).toHaveLength(1);
  expect(stored(1).stages.map((stage) => [stage.title, stage.order_index]).sort()).toEqual([["Этап 1", 0], ["Этап 2", 1]]);
});

it("reports a stage that fails again on the retry", async () => {
  await render();
  await click(".goals-fab-mobile");
  await setValue(q('input[name="title"]'), "Диплом");
  await setValue(q('input[name="target_date"]'), "2099-05-01");
  await click(".goal-type-chip:last-child");
  await addStage("Этап 1");
  api.createGoalStage.mockRejectedValue(new Error("Нет связи"));
  await submit();
  await submit();
  expect(goals).toHaveLength(1);
  expect(alertText(".goal-create-modal")).toBe("Сохранились не все этапы. Нет связи");
});

it("does not show a failed load as an empty goal list and lets the user retry", async () => {
  goals = [makeGoal()];
  api.fetchGoals.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await render();
  expect(container.textContent).not.toContain("Пока нет целей");
  expect(alertText()).toContain("Не удалось загрузить цели");
  await click('[role="alert"] button');
  expect(container.querySelectorAll(".goal-card")).toHaveLength(1);
  expect(q('[role="alert"]')).toBeNull();
});

it("keeps the goals on screen when the refetch after saving fails", async () => {
  goals = [makeGoal()];
  await render();
  await click('[title="Редактировать цель"]');
  await setValue(q('input[name="title"]'), "Новое имя");
  api.fetchGoals.mockRejectedValue(new TypeError("Failed to fetch"));
  await submit();
  expect(q(".goal-card-title").textContent).toBe("Новое имя");
  expect(alertText()).toContain("Не удалось загрузить цели");
});

it("names the icon buttons after their goal", async () => {
  goals = [makeGoal({ title: "Марафон" })];
  await render();
  expect(q('[title="Удалить цель"]').getAttribute("aria-label")).toBe("Удалить цель Марафон");
  await click('[title="Редактировать цель"]');
  expect(q(".goal-modal-close").getAttribute("aria-label")).toBe("Закрыть");
});
