import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WeekPlannerPage from "./WeekPlannerPage";
import { clearChangeFailures } from "../../components/planning/week/changeFailures";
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
  setWeekTaskDayStatus: vi.fn(),
  setWeekTaskStatus: vi.fn(),
  setWeekTaskDates: vi.fn(),
  moveWeekTaskDay: vi.fn(),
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
  clearChangeFailures();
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

describe("switching the view while requests are in flight", () => {
  let pending;
  const settle = (week, value) => act(async () => pending[week].splice(0).forEach((resolve) => resolve(value)));
  const defer = (week) => new Promise((resolve) => { (pending[week] ||= []).push(resolve); });
  const nextWeek = () => click(q('[aria-label="Следующая неделя"]'));

  beforeEach(() => {
    pending = {};
    api.fetchWeekTasks.mockImplementation(defer);
  });

  it("ignores the previous week arriving last", async () => {
    await render();
    await nextWeek();
    await settle("2026-10-12", [makeTask({ id: 2, name: "Неделя Б", start_date: "2026-10-13", end_date: "2026-10-13" })]);
    await settle("2026-10-05", [makeTask({ id: 1, name: "Неделя А" })]);
    expect(container.textContent).toContain("Неделя Б");
    expect(container.textContent).not.toContain("Неделя А");
  });

  it("ignores goals of the previous week arriving last", async () => {
    const row = (title) => [{ goal_id: 1, title, markers: [] }];
    const goalsPending = {};
    fetchGoalsWeekGrid.mockImplementation((week) => new Promise((resolve) => { goalsPending[week] = resolve; }));
    await render();
    await nextWeek();
    await act(async () => goalsPending["2026-10-12"](row("Цель Б")));
    await act(async () => goalsPending["2026-10-05"](row("Цель А")));
    expect(container.textContent).toContain("Цель Б");
    expect(container.textContent).not.toContain("Цель А");
  });

  it("does not reload or add tasks of a week that was left during a save", async () => {
    let finishSave;
    api.createWeekTask.mockImplementation((body) => new Promise((resolve) => {
      finishSave = () => resolve({ ...body, id: 30 });
    }));
    await render();
    await click(q('[aria-label="Добавить задачу"]'));
    await setValue(q('input[name="name"]'), "Поздняя");
    await act(async () => q(".task-modal-form").requestSubmit());
    await click(button("Отмена"));
    await nextWeek();
    await settle("2026-10-12", []);
    await act(async () => finishSave());
    expect(container.textContent).not.toContain("Поздняя");
  });

  it.each([
    ["ticking a task", "setWeekTaskStatus", ".week-row-title"],
    ["deleting a task", "deleteWeekTask", '[aria-label="Удалить «Бег»"]'],
  ])("names the task when %s fails over another week", async (_name, method, selector) => {
    let fail;
    api[method].mockImplementation(() => new Promise((_resolve, reject) => {
      fail = () => reject(new TypeError("Failed to fetch"));
    }));
    await render();
    await settle("2026-10-05", [makeTask()]);
    if (method === "deleteWeekTask") await click(button("Редактирование"));
    await click(q(selector));
    await nextWeek();
    await settle("2026-10-12", []);
    await act(async () => fail());
    expect(q('[role="alert"]').textContent).toContain("«Бег»: Не удалось");
  });

  it("keeps the template being edited when the real week arrives", async () => {
    api.fetchWeekTemplates.mockResolvedValue([
      { id: 5, name: "Шаблон", color: "#9B7BE8", tasks: [{ name: "Из шаблона", start_offset: 0, end_offset: 0 }] },
    ]);
    await render();
    await click(button("Применить шаблон"));
    await click(q(".template-edit-btn"));
    await settle("2026-10-05", [makeTask({ name: "Реальная" })]);
    expect(container.textContent).toContain("Из шаблона");
    expect(container.textContent).not.toContain("Реальная");
    expect(container.textContent).not.toContain("Загрузка");
  });
});

describe("a failed load", () => {
  const down = new TypeError("Failed to fetch");
  const emptyText = "Пока нет задач на эту неделю";

  it("is not shown as an empty week and can be retried", async () => {
    api.fetchWeekTasks.mockRejectedValueOnce(down);
    await render();
    expect(container.textContent).not.toContain(emptyText);
    expect(q('[role="alert"]').textContent).toContain("Не удалось загрузить задачи недели");

    api.fetchWeekTasks.mockResolvedValue([makeTask()]);
    await click(button("Повторить"));
    expect(container.textContent).toContain("Бег");
    expect(q('[role="alert"]')).toBeNull();
  });

  it("keeps tasks and goals of the same week after a background refetch", async () => {
    api.fetchWeekTasks.mockResolvedValue([makeTask()]);
    fetchGoalsWeekGrid.mockResolvedValue([{ goal_id: 1, title: "Диплом", markers: [] }]);
    await render();
    api.fetchWeekTasks.mockRejectedValue(down);
    fetchGoalsWeekGrid.mockRejectedValue(down);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(container.textContent).toContain("Бег");
    expect(container.textContent).toContain("Диплом");
    expect(q('[role="alert"]')).not.toBeNull();
  });

  it("does not leave tasks of the previous week on screen", async () => {
    api.fetchWeekTasks.mockResolvedValueOnce([makeTask()]);
    await render();
    let fail;
    api.fetchWeekTasks.mockImplementation(() => new Promise((_resolve, reject) => { fail = () => reject(down); }));
    await click(q('[aria-label="Следующая неделя"]'));
    expect(container.textContent).not.toContain("Бег");
    expect(container.textContent).not.toContain(emptyText);
    await act(async () => fail());
    expect(container.textContent).not.toContain("Бег");
    expect(container.textContent).not.toContain(emptyText);
  });
});

describe("a failed action", () => {
  const down = new TypeError("Failed to fetch");
  const alerts = () => [...container.querySelectorAll('[role="alert"]')].flatMap((el) =>
    (el.querySelector("div") ? [...el.querySelectorAll("div")] : [el]).map((line) => line.textContent));
  const template = { id: 5, name: "Шаблон", color: "#9B7BE8", tasks: [] };

  it("keeps the task form open with the reason", async () => {
    api.createWeekTask.mockRejectedValue(down);
    await render();
    await click(q('[aria-label="Добавить задачу"]'));
    await setValue(q('input[name="name"]'), "Новая");
    await act(async () => q(".task-modal-form").requestSubmit());
    expect(q(".task-modal-form [role='alert']").textContent).toBe("Не удалось сохранить задачу");
    expect(alerts()).toHaveLength(1);
    expect(q('input[name="name"]').value).toBe("Новая");

    await click(button("Отмена"));
    expect(alerts()).toEqual([]);
  });

  it("is reported for ticking and deleting a task", async () => {
    api.fetchWeekTasks.mockResolvedValue([makeTask()]);
    api.setWeekTaskStatus.mockRejectedValue(new Error("Неделя закрыта"));
    api.deleteWeekTask.mockRejectedValue(down);
    await render();
    await click(q(".week-row-title"));
    expect(alerts()).toEqual(["«Бег»: Неделя закрыта"]);
    await click(button("Редактирование"));
    await click(q('[aria-label="Удалить «Бег»"]'));
    expect(alerts()).toEqual(["«Бег»: Неделя закрыта", "«Бег»: Не удалось удалить задачу"]);
    expect(container.textContent).toContain("Бег");
  });

  it("restores the order when dragging was not saved", async () => {
    api.fetchWeekTasks.mockResolvedValue([
      makeTask({ id: 1, name: "Первая" }), makeTask({ id: 2, name: "Вторая", order_index: 1 }),
    ]);
    api.reorderWeekTasks.mockRejectedValue(down);
    await render();
    await click(button("Редактирование"));
    const names = () => [...container.querySelectorAll(".week-task-name-text")].map((el) => el.textContent);
    const fire = (index, name) => act(async () => container.querySelectorAll(".week-grid-row-wrap")[index]
      .dispatchEvent(new Event(name, { bubbles: true, cancelable: true })));
    await fire(0, "dragstart");
    await fire(1, "dragover");
    expect(names()).toEqual(["Вторая", "Первая"]);
    await fire(1, "dragend");
    expect(api.reorderWeekTasks).toHaveBeenCalledWith([2, 1]);
    expect(names()).toEqual(["Первая", "Вторая"]);
    expect(alerts()).toEqual(["Не удалось сохранить порядок задач"]);
  });

  it("is reported when a template is not saved", async () => {
    api.createWeekTemplate.mockRejectedValue(down);
    await render();
    await click(button("Сохранить как шаблон"));
    await setValue(q(".template-name-input"), "Шаблон");
    await click(q(".modal .week-add-btn"));
    expect(q('.modal [role="alert"]').textContent).toBe("Не удалось сохранить шаблон");
    expect(q(".template-name-input").value).toBe("Шаблон");
  });

  it("is reported in the template list", async () => {
    api.fetchWeekTemplates.mockResolvedValue([template]);
    api.applyWeekTemplate.mockRejectedValue(down);
    api.deleteWeekTemplate.mockRejectedValue(down);
    await render();
    await click(button("Применить шаблон"));
    await click(button("Применить"));
    expect(q('.modal [role="alert"]').textContent).toBe("Не удалось применить шаблон");
    await click(q(".template-delete-btn"));
    expect(q('.modal [role="alert"]').textContent).toBe("Не удалось удалить шаблон");
  });

  it("does not show an unloaded template list as empty", async () => {
    api.fetchWeekTemplates.mockRejectedValue(down);
    await render();
    await click(button("Применить шаблон"));
    expect(q('.modal [role="alert"]').textContent).toBe("Не удалось загрузить шаблоны");
    expect(container.textContent).not.toContain("Сохрани шаблон недели");
  });

  it("keeps the edited template on screen", async () => {
    api.fetchWeekTemplates.mockResolvedValue([template]);
    api.updateWeekTemplate.mockRejectedValue(down);
    await render();
    await click(button("Применить шаблон"));
    await click(q(".template-edit-btn"));
    await click(button("Сохранить шаблон"));
    expect(alerts()).toEqual(["Не удалось сохранить шаблон"]);
    expect(q(".template-edit-banner")).not.toBeNull();
  });
});

describe("a double click on save", () => {
  const pending = () => new Promise(() => {});

  it("creates one template", async () => {
    api.createWeekTemplate.mockImplementation(pending);
    await render();
    await click(button("Сохранить как шаблон"));
    await setValue(q(".template-name-input"), "Шаблон");
    await click(q(".modal .week-add-btn"));
    await click(q(".modal .week-add-btn"));
    expect(api.createWeekTemplate).toHaveBeenCalledTimes(1);
    expect(q(".modal .week-add-btn").disabled).toBe(true);
  });

  it("updates an edited template once", async () => {
    api.fetchWeekTemplates.mockResolvedValue([{ id: 5, name: "Шаблон", color: "#9B7BE8", tasks: [] }]);
    api.updateWeekTemplate.mockImplementation(pending);
    await render();
    await click(button("Применить шаблон"));
    await click(q(".template-edit-btn"));
    await click(button("Сохранить шаблон"));
    await click(button("Сохранить шаблон"));
    expect(api.updateWeekTemplate).toHaveBeenCalledTimes(1);
  });

  it("does not report a saved template as failed when the list refresh fails", async () => {
    api.createWeekTemplate.mockResolvedValue({ id: 6 });
    api.fetchWeekTemplates.mockRejectedValue(new TypeError("Failed to fetch"));
    await render();
    await click(button("Сохранить как шаблон"));
    await setValue(q(".template-name-input"), "Шаблон");
    await click(q(".modal .week-add-btn"));
    expect(q(".modal")).toBeNull();
    expect(q('[role="alert"]')).toBeNull();
  });
});

it("opens the task form as a named dialog and returns focus when it closes", async () => {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/week-plan?date=2026-10-07"]}><WeekPlannerPage /></MemoryRouter>
  ));
  q(".fab-button").focus();
  await click(q(".fab-button"));
  const dialog = q('[role="dialog"]');
  expect(document.getElementById(dialog.getAttribute("aria-labelledby")).textContent).toBe("Новая задача на неделю");
  expect(document.activeElement).toBe(dialog);
  await click(button("Отмена"));
  expect(document.activeElement).toBe(q(".fab-button"));
});

it("names the template buttons and the fields of a new template", async () => {
  api.fetchWeekTasks.mockResolvedValue([makeTask()]);
  api.fetchWeekTemplates.mockResolvedValue([{ id: 3, name: "Учёба", color: "#9B7BE8", tasks: [] }]);
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/week-plan?date=2026-10-07"]}><WeekPlannerPage /></MemoryRouter>
  ));
  await click(button("Применить шаблон"));
  expect(q(".template-edit-btn").getAttribute("aria-label")).toBe("Редактировать шаблон Учёба");
  expect(q(".template-delete-btn").getAttribute("aria-label")).toBe("Удалить шаблон Учёба");
  await click(button("Закрыть"));
  await click(button("Сохранить как шаблон"));
  expect(q(".template-name-input").getAttribute("aria-label")).toBe("Название шаблона");
  expect(container.querySelectorAll('.category-color-swatch[aria-pressed="true"]')).toHaveLength(1);
});
