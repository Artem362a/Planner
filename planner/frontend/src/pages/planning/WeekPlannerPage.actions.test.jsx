import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WeekPlannerPage from "./WeekPlannerPage";
import { clearChangeFailures } from "../../components/planning/week/changeFailures";
import * as api from "../../api/tasks";
import { fetchGoalsWeekGrid, toggleGoalDayItem, toggleGoalWeekItem } from "../../api/goals";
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
vi.mock("../../components/schedule/WeekScheduleModal", () => ({
  default: ({ weekStart }) => <div data-testid="schedule">{weekStart}</div>,
}));
vi.mock("../../components/categories/CategoryManagerModal", () => ({
  default: ({ onCategoriesChanged }) => <button type="button" onClick={onCategoriesChanged}>Категории изменились</button>,
}));

let container;
let root;

const makeTask = (overrides = {}) => ({
  id: 7, name: "Бег", category: null, important: false, status: 0, task_type: "normal",
  repeat_days: [], subtasks: [], start_date: "2026-10-06", end_date: "2026-10-06", order_index: 0,
  ...overrides,
});

const CATEGORIES = [
  { id: 1, key: "home", title: "Дом", color: "#102030", icon: "home" },
  { id: 2, key: "study", title: "Учёба", color: "#405060", icon: "book" },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 7, 12) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.resetAllMocks();
  clearChangeFailures();
  vi.spyOn(console, "error").mockImplementation(() => {});
  api.fetchCategories.mockResolvedValue(CATEGORIES);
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
  vi.useRealTimers();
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

const all = (selector) => [...container.querySelectorAll(selector)];
const names = () => all(".week-grid-row-wrap .week-task-name-text").map((el) => el.textContent);
// Полоски стоят в calc() от ширины дня: [первый день, сколько дней].
const spans = (selector) => all(selector).map(({ style }) =>
  [style.left, style.width].map((value) => Number(value.match(/(\d+) \* \(/)[1])));
const rowOf = (name) => all(".week-grid-row-wrap").find((row) => row.textContent.includes(name));
const submit = () => act(async () => q(".task-modal-form").requestSubmit());

describe("the week on screen", () => {
  it("opens the week of the date in the address and moves by seven days", async () => {
    await render("2026-10-11");
    expect(q(".app-header-center").textContent).toMatch(/^ПЛАН НА НЕДЕЛЮ 5 окт/);
    expect(q(".week-period-label").textContent).toBe("05.10.2026 – 11.10.2026");
    expect(all(".week-grid-cell--day").map((el) => el.textContent)).toEqual(["пн5.10", "вт6.10", "ср7.10", "чт8.10", "пт9.10", "сб10.10", "вс11.10"]);
    expect(q(".week-grid-cell--day.is-today").textContent).toContain("7.10");
    await click(q('[aria-label="Предыдущая неделя"]'));
    expect(q(".week-period-label").textContent).toBe("28.09.2026 – 04.10.2026");
    expect(api.fetchWeekTasks.mock.calls).toEqual([["2026-10-05"], ["2026-09-28"]]);
    expect(fetchGoalsWeekGrid.mock.calls).toEqual([["2026-10-05"], ["2026-09-28"]]);
  });

  it("sorts undone, important, category title, saved order", async () => {
    api.fetchWeekTasks.mockResolvedValue([
      makeTask({ id: 1, name: "готова", status: 1, important: true }),
      makeTask({ id: 2, name: "учёба", category: "study" }),
      makeTask({ id: 3, name: "дом 2", category: "home", order_index: 5 }),
      makeTask({ id: 4, name: "дом 1", category: "home", order_index: 1 }),
      makeTask({ id: 5, name: "важная", important: true, category: "study" }),
      makeTask({ id: 6, name: "без категории" }),
    ]);
    await render();
    expect(names()).toEqual(["важная", "дом 1", "дом 2", "учёба", "без категории", "✓ готова"]);
  });

  it("refetches on return to the tab, except while the task form is open", async () => {
    await render();
    const returnToTab = () => act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await returnToTab();
    expect(api.fetchWeekTasks).toHaveBeenCalledTimes(2);
    expect(fetchGoalsWeekGrid).toHaveBeenCalledTimes(2);
    await click(q(".fab-button"));
    await returnToTab();
    expect(api.fetchWeekTasks).toHaveBeenCalledTimes(2);
  });

  it("offers the schedule only while it is connected", async () => {
    fetchScheduleSubscription.mockResolvedValue({ connected: true });
    await render();
    await click(button("Расписание"));
    expect(q('[data-testid="schedule"]').textContent).toBe("2026-10-05");
    fetchScheduleSubscription.mockResolvedValue({ connected: false });
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(q('[data-testid="schedule"]')).toBeNull();
    expect(button("Расписание")).toBeUndefined();
  });
});

describe("task bars", () => {
  it("cuts the range at the edges of the week and marks overdue tasks", async () => {
    api.fetchWeekTasks.mockResolvedValue([
      makeTask({ id: 1, name: "внутри", start_date: "2026-10-07", end_date: "2026-10-09" }),
      makeTask({ id: 2, name: "шире", start_date: "2026-10-01", end_date: "2026-10-20", order_index: 1 }),
      makeTask({ id: 3, name: "вчера", order_index: 2 }),
    ]);
    await render();
    expect(spans(".week-grid-task-bar")).toEqual([[2, 3], [0, 7], [1, 1]]);
    expect(rowOf("внутри").querySelector(".week-grid-row--overdue")).toBeNull();
    expect(rowOf("вчера").querySelector(".week-grid-row--overdue")).not.toBeNull();
    expect(rowOf("вчера").querySelector(".week-grid-task-bar--overdue").style.backgroundColor).toBe("rgb(220, 220, 255)");
  });

  it("fills the share of subtasks and of the volume", async () => {
    const until = { end_date: "2026-10-09" };
    api.fetchWeekTasks.mockResolvedValue([
      makeTask({ id: 1, name: "подзадачи", ...until, category: "home", subtasks: [{ id: 1, title: "a", done: true }, { id: 2, title: "b" }] }),
      makeTask({ id: 2, name: "объём", ...until, category: "study", task_type: "volume", volume_value: 40, volume_done: 10, volume_unit: "стр." }),
      makeTask({ id: 3, name: "вчера", subtasks: [{ id: 1, title: "a", done: false }] }),
    ]);
    await render();
    const progress = (name) => rowOf(name).querySelector(".week-grid-task-progress");
    expect(progress("подзадачи").title).toBe("Выполнено 1 из 2 подзадач");
    const fill = (name) => progress(name).querySelector(".week-grid-task-progress-fill");
    expect(fill("подзадачи").style.width).toBe("50%");
    expect(progress("подзадачи").firstChild.style.backgroundColor).toBe("rgba(16, 32, 48, 0.22)");
    expect(progress("объём").title).toBe("Сделано 10 из 40 стр.");
    expect(fill("объём").style.width).toBe("25%");
    expect(fill("вчера")).toBeNull();
    expect(progress("вчера").firstChild.style.backgroundColor).toBe("rgba(212, 106, 106, 0.22)");
  });

  it("splits a recurring task by the status of its days", async () => {
    api.fetchWeekTasks.mockResolvedValue([makeTask({
      task_type: "recurring", repeat_days: [4, 0, 1, 2], start_date: "2026-10-05", end_date: "2026-10-11",
      day_status: { "2026-10-05": 1, "2026-10-06": 1, "2026-10-07": 0, "2026-10-09": 0 },
    })]);
    await render();
    expect(spans(".week-grid-task-bar")).toEqual([[0, 2], [2, 1], [4, 1]]);
    expect(all(".week-grid-task-bar").map((el) => el.classList.contains("week-grid-task-bar--done"))).toEqual([true, false, false]);
    expect(all(".week-grid-task-bar--single")).toHaveLength(2);
  });

  it("fills each day of a recurring volume task with its part of the weekly goal", async () => {
    api.fetchWeekTasks.mockResolvedValue([makeTask({
      task_type: "recurring", repeat_days: [0, 2, 4], start_date: "2026-10-05", end_date: "2026-10-11",
      volume_value: 6, volume_unit: "км", volume_done: 1,
      day_status: { "2026-10-05": 0, "2026-10-07": 1, "2026-10-09": 0 }, day_volume: { "2026-10-05": 1 },
    })]);
    await render();
    expect(spans(".week-grid-task-progress")).toEqual([[0, 1], [2, 1], [4, 1]]);
    expect(all(".week-grid-task-progress").map((el) => el.querySelector(".week-grid-task-progress-fill")?.style.width))
      .toEqual(["50%", "100%", undefined]);
    expect(q(".week-grid-task-progress").title).toBe("1 км в этот день · за неделю 1 из 6");
  });
});

describe("ticking", () => {
  it("toggles a normal task both ways", async () => {
    let task = makeTask();
    api.fetchWeekTasks.mockImplementation(async () => [task]);
    api.setWeekTaskStatus.mockImplementation(async (_id, status) => (task = { ...task, status }));
    await render();
    await click(q(".week-row-title"));
    expect(api.setWeekTaskStatus).toHaveBeenLastCalledWith(7, 1, "2026-10-05");
    expect(names()).toEqual(["✓ Бег"]);
    await click(q(".week-grid-task-bar"));
    expect(api.setWeekTaskStatus).toHaveBeenLastCalledWith(7, 0, "2026-10-05");
    expect(names()).toEqual(["Бег"]);
    expect(api.updateWeekTask).not.toHaveBeenCalled();
  });

  it("closes and reopens the whole week of a recurring task", async () => {
    const days = (status) => ({ "2026-10-05": status, "2026-10-07": status });
    let task = makeTask({ task_type: "recurring", repeat_days: [0, 2], start_date: "2026-10-05", end_date: "2026-10-18", day_status: days(0) });
    api.fetchWeekTasks.mockImplementation(async () => [task]);
    api.setWeekTaskWeekStatus.mockImplementation(async (id, week, status) => (task = { ...task, day_status: days(status) }));
    await render();
    await click(q(".week-row-title"));
    await click(q(".week-row-title"));
    expect(api.setWeekTaskWeekStatus.mock.calls).toEqual([[7, "2026-10-05", 1], [7, "2026-10-05", 0]]);
    expect(api.updateWeekTask).not.toHaveBeenCalled();
  });

  it("sends each kind of goal marker to its own endpoint and rereads the goals", async () => {
    const marker = (overrides) => ({ date: "2026-10-06", title: "Отметка", done: false, ...overrides });
    fetchGoalsWeekGrid.mockResolvedValue([{
      goal_id: 9, title: "Диплом", category_key: "study",
      markers: [
        marker({ kind: "stage", stage_id: 4 }), marker({ kind: "stage", stage_id: 5, done: true }),
        marker({ kind: "recurring", date: "2026-10-07" }), marker({ kind: "goal", date: "2026-10-08" }),
      ],
    }]);
    await render();
    const markers = all(".week-goal-marker");
    expect(markers.map((el) => el.textContent)).toEqual(["", "✓", "", ""]);
    expect(all(".week-goal-cell-stack")).toHaveLength(3);
    expect(all(".week-goal-marker-label")).toHaveLength(2);
    expect(markers[0].style.getPropertyValue("--goal-accent")).toBe("#405060");
    for (const index of [0, 2, 3]) await click(markers[index]);
    expect(toggleGoalWeekItem.mock.calls).toEqual([
      [{ kind: "stage", goal_id: 9, stage_id: 4, week_start: "2026-10-05" }],
      [{ kind: "goal", goal_id: 9, stage_id: null, week_start: "2026-10-05" }],
    ]);
    expect(toggleGoalDayItem.mock.calls).toEqual([[{ goal_id: 9, stage_id: null, day: "2026-10-07" }]]);
    expect(fetchGoalsWeekGrid).toHaveBeenCalledTimes(4);
  });
});

describe("the volume popover", () => {
  const volumeTask = makeTask({
    task_type: "volume", volume_value: 40, volume_unit: "стр.", volume_done: 5,
    start_date: "2026-10-06", end_date: "2026-10-08", day_volume: { "2026-10-07": 5 },
  });
  const popover = () => document.querySelector(".week-volume-pop");
  const clickBarAt = async (clientX) => {
    q(".week-grid-days-track").getBoundingClientRect = () => ({ left: 0, width: 700, top: 0, bottom: 40 });
    await act(async () => q(".week-grid-task-progress").dispatchEvent(new MouseEvent("click", { bubbles: true, clientX })));
  };

  it("opens for today from the title and saves the amount", async () => {
    api.fetchWeekTasks.mockResolvedValue([volumeTask]);
    await render();
    await click(q(".week-row-title"));
    expect(popover().getAttribute("aria-label")).toBe("Объём за ср, 07.10");
    expect(popover().querySelector("input").value).toBe("5");
    expect(popover().querySelector(".week-volume-pop-meta").textContent).toBe("Всего: 5 из 40 стр.");
    await setValue(popover().querySelector("input"), "12");
    await act(async () => popover().querySelector("form").requestSubmit());
    expect(api.logWeekTaskVolume).toHaveBeenCalledWith(7, "2026-10-07", 12);
    expect(api.fetchWeekTasks).toHaveBeenCalledTimes(2);
    expect(popover()).toBeNull();
  });

  it("opens from the bar for the day under the pointer, but not outside the task", async () => {
    api.fetchWeekTasks.mockResolvedValue([volumeTask]);
    await render();
    await clickBarAt(150);
    expect(popover().getAttribute("aria-label")).toContain("06.10");
    await clickBarAt(690);
    expect(popover().getAttribute("aria-label")).toContain("08.10");
  });

  it("opens a recurring task only on its days", async () => {
    api.fetchWeekTasks.mockResolvedValue([{
      ...volumeTask, task_type: "recurring", repeat_days: [0, 4], start_date: "2026-10-05", end_date: "2026-10-18",
    }]);
    await render();
    await clickBarAt(350);
    expect(popover().getAttribute("aria-label")).toContain("09.10");
    expect(popover().querySelector(".week-volume-pop-meta").textContent).toBe("За неделю: 5 из 40 стр.");
  });

  it("completes the task as a whole", async () => {
    api.fetchWeekTasks.mockResolvedValue([volumeTask]);
    await render();
    await click(q(".week-row-title"));
    await click(popover().querySelector(".week-volume-pop-done"));
    expect(api.setWeekTaskStatus).toHaveBeenCalledWith(7, 1, "2026-10-05");
    expect(popover()).toBeNull();
  });
});

describe("the task form", () => {
  const created = () => api.createWeekTask.mock.lastCall[0];

  beforeEach(() => {
    api.createWeekTask.mockImplementation(async (body) => ({ ...body, id: 30, order_index: 9 }));
  });

  it("creates a normal task with subtasks for the picked days", async () => {
    await render();
    await click(q(".fab-button"));
    await setValue(q('input[name="name"]'), "  Новая ");
    await click(q('input[name="important"]'));
    const days = all(".week-range-day input");
    await click(days[4]);
    expect(all(".week-range-day.is-anchor")).toHaveLength(1);
    await click(days[2]);
    expect(all(".week-range-day.is-selected").map((el) => el.textContent)).toEqual(["Ср", "Чт", "Пт"]);
    expect(all(".week-range-day.is-edge").map((el) => el.textContent)).toEqual(["Ср", "Пт"]);
    for (const title of ["Раз", "Два"]) {
      vi.setSystemTime(Date.now() + 1); // из времени получаются id подзадач
      await setValue(q(".subtasks-form-input-row input"), title);
      await click(q('[aria-label="Добавить подзадачу"]'));
    }
    expect(q(".subtasks-form-input-row input").value).toBe("");
    await click(q('[aria-label="Удалить подзадачу Раз"]'));
    api.fetchWeekTasks.mockReturnValue(new Promise(() => {}));
    await submit();
    expect(created()).toEqual({
      name: "Новая", start_date: "2026-10-07", end_date: "2026-10-09", category: "home", important: true, status: 0,
      task_type: "normal", repeat_days: [], volume_value: null, volume_unit: null,
      subtasks: [{ id: expect.any(Number), title: "Два", done: false }],
    });
    expect(q(".modal")).toBeNull();
    expect(names()).toEqual(["Новая"]);
  });

  it("creates a recurring volume task for the whole week", async () => {
    await render();
    await click(q(".fab-button"));
    await setValue(q('input[name="name"]'), "Пробежка");
    await click(q('input[value="recurring"]'));
    expect(q(".modal-wide")).not.toBeNull();
    for (const index of [4, 0, 2, 2]) await click(all(".week-repeat-day input")[index]);
    await click(q('input[name="isVolume"]'));
    expect(q(".subtasks-form-block")).toBeNull();
    await setValue(q('[aria-label="Объём"]'), "12");
    await setValue(q('[aria-label="Единица"]'), " км ");
    await submit();
    expect(created()).toMatchObject({
      start_date: "2026-10-05", end_date: "2026-10-11", task_type: "recurring", repeat_days: [0, 4],
      volume_value: 12, volume_unit: "км", subtasks: [],
    });
  });

  it("does not save a task without a name", async () => {
    await render();
    await click(q(".fab-button"));
    await setValue(q('input[name="name"]'), "  ");
    await submit();
    expect(api.createWeekTask).not.toHaveBeenCalled();
    expect(q(".modal")).not.toBeNull();
  });

  it("fills in the edited task, keeps its progress and rereads the week", async () => {
    const task = makeTask({
      category: "study", important: true, task_type: "recurring", repeat_days: [0], volume_value: 3, volume_unit: "км", volume_done: 2,
      start_date: "2026-10-05", end_date: "2026-10-11", day_status: { "2026-10-05": 0 }, day_volume: { "2026-10-05": 2 },
    });
    api.fetchWeekTasks.mockResolvedValueOnce([task]).mockReturnValue(new Promise(() => {}));
    api.updateWeekTask.mockImplementation(async (id, body) => ({ ...body, id, day_status: {}, day_volume: {}, volume_done: 0 }));
    await render();
    await click(button("Редактирование"));
    await click(q(".week-row-title"));
    expect(q(".modal h3").textContent).toBe("Редактировать задачу недели");
    expect(q('input[name="important"]').checked).toBe(true);
    expect(q('input[value="recurring"]').checked).toBe(true);
    expect(q('input[name="isVolume"]').checked).toBe(true);
    expect([q('[aria-label="Объём"]').value, q('[aria-label="Единица"]').value]).toEqual(["3", "км"]);
    await submit();
    expect(api.updateWeekTask).toHaveBeenCalledWith(7, { ...task, subtasks: [] });
    expect(api.fetchWeekTasks).toHaveBeenCalledTimes(2);
    expect(q(".week-grid-task-progress").title).toBe("2 км в этот день · за неделю 2 из 3");
  });

  it("falls back to the default category when the chosen one is deleted", async () => {
    api.fetchWeekTasks.mockResolvedValue([makeTask({ category: "study" })]);
    await render();
    await click(button("Редактирование"));
    await click(q(".week-row-title"));
    await click(q(".category-picker-trigger"));
    await click(document.querySelector(".category-picker-manage"));
    api.fetchCategories.mockResolvedValue([CATEGORIES[0]]);
    await click(button("Категории изменились"));
    await submit();
    expect(api.updateWeekTask.mock.lastCall[1].category).toBe("home");
  });

  it("deletes a task after a confirmation only", async () => {
    api.fetchWeekTasks.mockResolvedValue([makeTask()]);
    await render();
    await click(button("Редактирование"));
    confirm.mockReturnValueOnce(false);
    await click(q('[aria-label="Удалить «Бег»"]'));
    expect(api.deleteWeekTask).not.toHaveBeenCalled();
    confirm.mockReturnValueOnce(true);
    api.fetchWeekTasks.mockResolvedValue([]);
    await click(q('[aria-label="Удалить «Бег»"]'));
    expect(confirm).toHaveBeenLastCalledWith("Удалить задачу «Бег»?");
    expect(api.deleteWeekTask).toHaveBeenCalledWith(7);
    expect(names()).toEqual([]);
  });
});

it("does not move a row into another group by dragging", async () => {
  api.fetchWeekTasks.mockResolvedValue([
    makeTask({ id: 1, name: "Важная", important: true }), makeTask({ id: 2, name: "Обычная" }),
  ]);
  await render();
  await click(button("Редактирование"));
  const fire = (index, name) => act(async () => all(".week-grid-row-wrap")[index]
    .dispatchEvent(new Event(name, { bubbles: true, cancelable: true })));
  await fire(1, "dragstart");
  expect(all(".is-dragging")).toHaveLength(1);
  await fire(0, "dragover");
  await fire(1, "dragend");
  expect(names()).toEqual(["Важная", "Обычная"]);
  expect(api.reorderWeekTasks).toHaveBeenCalledWith([1, 2]);
  expect(all(".is-dragging")).toHaveLength(0);
});

describe("week templates", () => {
  const template = {
    id: 5, name: "Шаблон", color: "#7C67D8",
    tasks: [
      { name: "Первая", category: "home", start_offset: 1, end_offset: 3, subtasks: [{ id: 1, title: "a", done: false }] },
      { name: "Вторая", category: "home", task_type: "recurring", repeat_days: [0, 6], start_offset: 0, end_offset: 6, volume_value: 4, volume_unit: "раз" },
    ],
  };
  const openTemplate = async () => {
    api.fetchWeekTemplates.mockResolvedValue([template]);
    await render();
    await click(button("Применить шаблон"));
    await click(q(".template-edit-btn"));
  };

  it("saves the visible week with offsets inside it", async () => {
    api.fetchWeekTasks.mockResolvedValue([
      makeTask({ id: 1, name: "Шире", start_date: "2026-10-01", end_date: "2026-10-08", order_index: 1, status: 0 }),
      makeTask({ id: 2, name: "Готовая", status: 1, category: "home", important: true }),
    ]);
    await render();
    await click(button("Сохранить как шаблон"));
    await click(all(".category-color-swatch")[2]);
    await click(q(".modal .week-add-btn"));
    expect(api.createWeekTemplate).not.toHaveBeenCalled();
    await setValue(q(".template-name-input"), " Учёба ");
    await click(q(".modal .week-add-btn"));
    const common = { task_type: "normal", repeat_days: [], volume_value: null, volume_unit: null, subtasks: [] };
    expect(api.createWeekTemplate).toHaveBeenCalledWith({
      name: "Учёба", color: "#5A6FD1",
      tasks: [
        { ...common, name: "Шире", category: null, important: false, status: 0, start_offset: 0, end_offset: 3 },
        { ...common, name: "Готовая", category: "home", important: true, status: 1, start_offset: 1, end_offset: 1 },
      ],
    });
    expect(q(".modal")).toBeNull();
  });

  it("applies a template to the week on screen and rereads it", async () => {
    api.fetchWeekTemplates.mockResolvedValue([template]);
    await render();
    await click(button("Применить шаблон"));
    api.fetchWeekTasks.mockResolvedValue([makeTask()]);
    await click(button("Применить"));
    expect(api.applyWeekTemplate).toHaveBeenCalledWith(5, "2026-10-05");
    expect(q(".modal")).toBeNull();
    expect(names()).toEqual(["Бег"]);
  });

  it("deletes a template from the list", async () => {
    api.fetchWeekTemplates.mockResolvedValue([template]);
    await render();
    await click(button("Применить шаблон"));
    await click(q(".template-delete-btn"));
    expect(confirm).toHaveBeenCalledWith('Удалить шаблон "Шаблон"?');
    expect(api.deleteWeekTemplate).toHaveBeenCalledWith(5);
    expect(all(".template-item")).toHaveLength(0);
  });

  it("edits a template locally and sends it as a whole", async () => {
    fetchGoalsWeekGrid.mockResolvedValue([{ goal_id: 1, title: "Диплом", markers: [] }]);
    await openTemplate();
    expect(q(".app-header-center").textContent).toBe("РЕДАКТИРОВАНИЕ ШАБЛОНА: Шаблон");
    expect(container.textContent).not.toContain("Диплом");
    expect(names()).toEqual(["Первая", "Вторая"]);
    expect(button("Сохранить как шаблон").disabled).toBe(true);
    expect(q('[aria-label="Следующая неделя"]').disabled).toBe(true);

    await click(q(".week-row-title")); // в шаблоне клик всегда открывает правку
    await setValue(q('input[name="name"]'), "Первая!");
    await submit();
    await click(q(".fab-button"));
    await setValue(q('input[name="name"]'), "Третья");
    await submit();
    await click(button("Редактирование"));
    await click(q('[aria-label="Удалить «Вторая»"]'));
    const fire = (index, name) => act(async () => all(".week-grid-row-wrap")[index]
      .dispatchEvent(new Event(name, { bubbles: true, cancelable: true })));
    await fire(1, "dragstart");
    await fire(0, "dragover");
    await fire(0, "dragend");
    expect(names()).toEqual(["Третья", "Первая!"]);

    api.updateWeekTemplate.mockResolvedValue({ ...template, name: "Иначе" });
    await setValue(q(".template-edit-banner-name"), " Иначе ");
    api.fetchWeekTasks.mockResolvedValue([makeTask()]);
    await click(button("Сохранить шаблон"));
    const common = { category: "home", important: false, status: 0, task_type: "normal", repeat_days: [], volume_value: null, volume_unit: null };
    expect(api.updateWeekTemplate).toHaveBeenCalledWith(5, {
      name: "Иначе", color: "#7C67D8",
      tasks: [
        { ...common, name: "Первая!", start_offset: 1, end_offset: 3, subtasks: [{ id: 1, title: "a", done: false }] },
        { ...common, name: "Третья", start_offset: 0, end_offset: 0, subtasks: [] },
      ],
    });
    for (const method of ["createWeekTask", "updateWeekTask", "deleteWeekTask", "reorderWeekTasks"]) {
      expect(api[method]).not.toHaveBeenCalled();
    }
    expect(q(".template-edit-banner")).toBeNull();
    expect(names()).toEqual(["Бег"]);
  });

  it("returns to the real week on cancel", async () => {
    await openTemplate();
    api.fetchWeekTasks.mockResolvedValue([makeTask()]);
    await click(button("Отмена"));
    expect(api.updateWeekTemplate).not.toHaveBeenCalled();
    expect(names()).toEqual(["Бег"]);
    expect(api.fetchWeekTasks.mock.calls).toEqual([["2026-10-05"], ["2026-10-05"]]);
  });
});
