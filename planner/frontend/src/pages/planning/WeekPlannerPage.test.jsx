import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WeekPlannerPage from "./WeekPlannerPage";
import * as api from "../../api/tasks";
import { fetchGoalsWeekGrid } from "../../api/goals";
import { fetchScheduleSubscription } from "../../api/schedule";

vi.mock("../../api/tasks", () => ({
  fetchCategories: vi.fn(),
  createWeekTemplate: vi.fn(),
  fetchWeekTemplates: vi.fn(),
  applyWeekTemplate: vi.fn(),
  updateWeekTemplate: vi.fn(),
  deleteWeekTemplate: vi.fn(),
  fetchWeekTasks: vi.fn(),
  createWeekTask: vi.fn(),
  updateWeekTask: vi.fn(),
  deleteWeekTask: vi.fn(),
  reorderWeekTasks: vi.fn(),
  setWeekTaskWeekStatus: vi.fn(),
  logWeekTaskVolume: vi.fn(),
}));
vi.mock("../../api/goals", () => ({
  fetchGoalsWeekGrid: vi.fn(),
  toggleGoalWeekItem: vi.fn(),
  toggleGoalDayItem: vi.fn(),
}));
vi.mock("../../api/schedule", () => ({ fetchScheduleSubscription: vi.fn() }));
vi.mock("../../components/schedule/WeekScheduleModal", () => ({ default: () => null }));
vi.mock("../../components/categories/CategoryManagerModal", () => ({ default: () => null }));

let container;
let root;

const makeTask = (overrides = {}) => ({
  id: 7, name: "Бег", category: null, important: false, status: 0, task_type: "normal",
  repeat_days: [], subtasks: [], start_date: "2026-10-06", end_date: "2026-10-06", order_index: 0,
  ...overrides,
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  api.fetchCategories.mockResolvedValue([]);
  api.fetchWeekTasks.mockResolvedValue([]);
  api.fetchWeekTemplates.mockResolvedValue([]);
  api.updateWeekTask.mockImplementation(async (id, body) => ({ ...body, id }));
  fetchGoalsWeekGrid.mockResolvedValue([]);
  fetchScheduleSubscription.mockResolvedValue({ connected: false });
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
const click = (element) => act(async () => element.click());
const button = (name) => [...container.querySelectorAll("button")].find((el) => el.textContent.trim() === name);
const setValue = (element, value) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
});
const render = (date = "2026-10-07") => act(async () => root.render(
  <MemoryRouter initialEntries={[`/week?date=${date}`]}><WeekPlannerPage /></MemoryRouter>
));

describe("editing a task longer than the visible week", () => {
  async function openEditor(task, date) {
    api.fetchWeekTasks.mockResolvedValue([task]);
    await render(date);
    await click(button("Редактирование"));
    await click(q('[aria-label="Изменить «Бег»"]'));
  }

  async function renameAndSave() {
    const name = q('.task-modal-form input[name="name"]');
    await setValue(name, "Бег утром");
    await act(async () => name.form.requestSubmit());
    expect(api.updateWeekTask).toHaveBeenCalledTimes(1);
    return api.updateWeekTask.mock.calls[0][1];
  }

  const recurring = makeTask({
    task_type: "recurring", repeat_days: [0, 2], start_date: "2026-10-05", end_date: "2026-10-18",
  });

  it("keeps the dates of a recurring task renamed from its second week", async () => {
    await openEditor(recurring, "2026-10-14");
    expect(await renameAndSave()).toMatchObject({
      name: "Бег утром", start_date: "2026-10-05", end_date: "2026-10-18",
    });
  });

  it("keeps the dates of a normal task that ends after the visible week", async () => {
    await openEditor(makeTask({ start_date: "2026-10-08", end_date: "2026-10-18" }));
    await click(q('input[name="isVolume"]'));
    await setValue(q('[aria-label="Объём"]'), "10");
    expect(await renameAndSave()).toMatchObject({
      task_type: "volume", start_date: "2026-10-08", end_date: "2026-10-18",
    });
  });

  it("sends the days picked by the user", async () => {
    await openEditor(makeTask({ start_date: "2026-10-08", end_date: "2026-10-18" }));
    const days = () => container.querySelectorAll(".week-range-day input");
    await click(days()[1]);
    await click(days()[3]);
    expect(await renameAndSave()).toMatchObject({ start_date: "2026-10-06", end_date: "2026-10-08" });
  });

  it("uses the visible week after switching between normal and recurring", async () => {
    await openEditor(makeTask({ start_date: "2026-10-08", end_date: "2026-10-18" }));
    await click(q('input[name="taskType"][value="recurring"]'));
    expect(await renameAndSave()).toMatchObject({
      task_type: "recurring", start_date: "2026-10-05", end_date: "2026-10-11",
    });
  });
});
