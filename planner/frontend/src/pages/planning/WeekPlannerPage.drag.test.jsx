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
  setWeekTaskRepeatDays: vi.fn(),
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
let server; // задачи «на сервере» по id

const WEEK = "2026-10-05";
const plain = (overrides = {}) => ({
  id: 7, name: "Бег", category: null, important: false, status: 0, task_type: "normal",
  repeat_days: [], subtasks: [], start_date: "2026-10-06", end_date: "2026-10-07", order_index: 0,
  ...overrides,
});
const recurring = (overrides = {}) => plain({
  task_type: "recurring", repeat_days: [0, 1, 2], start_date: "2026-10-05", end_date: "2026-10-11",
  day_status: { "2026-10-05": 0, "2026-10-06": 0, "2026-10-07": 0 }, ...overrides,
});

// Колонка названий — 0–200, дни по 100px, строки ниже 50px.
const RECTS = [
  ["week-grid-excel", [0, 0, 900, 500]],
  ["week-grid-cell--corner", [0, 0, 200, 50]],
  ["week-grid-days-track", [200, 50, 700, 50]],
];
const dayX = (day, shift = 50) => 200 + day * 100 + shift;
const NEXT_MONDAY_X = 905;
const PREVIOUS_SUNDAY_X = 180;

function mockRect() {
  const [left, top, width, height] =
    RECTS.find(([name]) => this.classList.contains(name))?.[1] ?? [0, 50, 900, 50];
  return { left, top, width, height, right: left + width, bottom: top + height };
}

const update = (id, changes) => {
  server.set(id, { ...server.get(id), ...changes });
  return server.get(id);
};

function stretchOnServer(id, { add, remove }) {
  const { day_status, ...task } = server.get(id);
  const days = Object.fromEntries([...Object.entries(day_status), ...add.map((day) => [day, day_status[day] ?? 0])]
    .filter(([day]) => !remove.includes(day)));
  const repeat_days = Object.keys(days).map((day) => (new Date(day).getUTCDay() + 6) % 7).sort();
  const dates = [task.start_date, task.end_date, ...add].sort();
  return update(id, { day_status: days, repeat_days, start_date: dates[0], end_date: dates.at(-1) });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date(2026, 9, 7, 12) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.resetAllMocks();
  clearChangeFailures();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(mockRect);
  // jsdom не ограничивает прокрутку; здесь сетка помещается целиком.
  vi.spyOn(HTMLElement.prototype, "scrollLeft", "set").mockImplementation(() => {});
  server = new Map();
  api.fetchCategories.mockResolvedValue([]);
  api.fetchWeekTemplates.mockResolvedValue([]);
  api.fetchWeekTasks.mockImplementation(async () => [...server.values()]);
  api.updateWeekTask.mockImplementation(async (id, body) => update(id, body));
  api.setWeekTaskStatus.mockImplementation(async (id, status) => update(id, { status }));
  api.setWeekTaskDates.mockImplementation(async (id, { start_date, end_date }) => update(id, { start_date, end_date }));
  api.setWeekTaskDayStatus.mockImplementation(async (id, day, status) =>
    update(id, { day_status: { ...server.get(id).day_status, [day]: status } }));
  api.moveWeekTaskDay.mockImplementation(async (id) => server.get(id));
  api.setWeekTaskRepeatDays.mockImplementation(async (id, body) => stretchOnServer(id, body));
  fetchGoalsWeekGrid.mockResolvedValue([]);
  fetchScheduleSubscription.mockResolvedValue({ connected: false });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  // Незаконченная очередь спрашивала бы о закрытии вкладки и в следующих тестах.
  for (let i = 0; i < 3; i += 1) await wait(30_000);
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const q = (selector) => container.querySelector(selector);
const all = (selector) => [...container.querySelectorAll(selector)];
const click = (element) => act(async () => element.click());
const button = (name) => all("button").find((el) => el.textContent.trim() === name);
const wait = (ms) => act(async () => vi.advanceTimersByTime(ms));
const bar = (selector = "[data-grip=bar]") => q(selector);
// Строки о несохранённом — без заголовка и кнопки вокруг них.
const alerts = () => all('[role="alert"]').flatMap((el) =>
  (el.querySelector("div") ? [...el.querySelectorAll("div")] : [el]).map((line) => line.textContent));
const names = () => all(".week-task-name-text").map((el) => el.textContent);
const form = () => q(".task-modal-form");
const spans = () => all("[data-grip=bar]").map(({ style }) =>
  [style.left, style.width].map((value) => Number(value.match(/(\d+) \* \(/)[1])));

async function render(...tasks) {
  await renderAt("2026-10-07", ...tasks);
}

async function renderAt(date, ...tasks) {
  tasks.forEach((task) => server.set(task.id, task));
  await act(async () => root.render(
    <MemoryRouter initialEntries={[`/week?date=${date}`]}><WeekPlannerPage /></MemoryRouter>
  ));
}

function pointer(target, type, x, { y = 75, touch = false, ...rest } = {}) {
  const event = new PointerEvent(type, {
    bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true,
    pointerType: touch ? "touch" : "mouse", button: 0, buttons: type === "pointerup" ? 0 : 1, ...rest,
  });
  return act(async () => { target.dispatchEvent(event); });
}

async function hold(element, x) {
  await pointer(element, "pointerdown", x, { touch: true });
  await wait(450);
}

// Как в браузере: после отпускания мыши приходит клик.
async function release(element, x, options) {
  await pointer(document.body, "pointerup", x, options);
  await click(element);
  await wait(0);
}

async function drag(element, fromX, toX, options) {
  await pointer(element, "pointerdown", fromX);
  await pointer(document.body, "pointermove", toX, options);
  await release(element, toX, options);
}

const datesBody = (start_date, end_date, from_start_date, from_end_date) =>
  ({ start_date, end_date, from_start_date, from_end_date, week_start: WEEK });

function deferDates() {
  const requests = [];
  api.setWeekTaskDates.mockImplementation((id, body) => new Promise((resolve, reject) => {
    requests.push({
      body,
      finish: () => act(async () => resolve(update(id, { start_date: body.start_date, end_date: body.end_date }))),
      fail: (error) => act(async () => reject(error)),
    });
  }));
  return requests;
}

describe("dragging with the mouse", () => {
  it("moves a plain task by the grabbed day and does not tick it", async () => {
    await render(plain());
    await pointer(bar(), "pointerdown", dayX(2));
    await pointer(document.body, "pointermove", dayX(4));
    expect(spans()).toEqual([[3, 2]]);
    expect(bar().classList.contains("is-moving")).toBe(true);
    expect(api.setWeekTaskDates).not.toHaveBeenCalled();
    await release(bar(), dayX(4));
    expect(api.setWeekTaskDates.mock.calls)
      .toEqual([[7, datesBody("2026-10-08", "2026-10-09", "2026-10-06", "2026-10-07")]]);
    expect(spans()).toEqual([[3, 2]]);
    expect(api.setWeekTaskStatus).not.toHaveBeenCalled();
    expect(api.fetchWeekTasks).toHaveBeenCalledTimes(2);
  });

  it("stays a click below the threshold, and the click after a drag works again", async () => {
    await render(plain());
    await drag(bar(), dayX(1), dayX(1) + 4);
    expect(api.setWeekTaskStatus).toHaveBeenCalledTimes(1);
    await click(bar());
    await drag(bar(), dayX(1), dayX(3));
    await click(bar());
    expect(api.setWeekTaskStatus).toHaveBeenCalledTimes(3);
    expect(api.setWeekTaskDates).toHaveBeenCalledTimes(1);
  });

  it("is cancelled by Esc, a lost pointer, a hidden tab and a drop outside", async () => {
    await render(plain());
    const start = async () => {
      await pointer(bar(), "pointerdown", dayX(1));
      await pointer(document.body, "pointermove", dayX(4));
      expect(spans()).toEqual([[4, 2]]);
    };
    const cancels = [
      () => act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))),
      () => pointer(document.body, "pointercancel", dayX(4)),
      () => act(async () => document.dispatchEvent(new Event("visibilitychange"))),
      () => pointer(document.body, "pointermove", dayX(4), { buttons: 0 }),
    ];
    for (const cancel of cancels) {
      await start();
      await cancel();
      expect(spans()).toEqual([[1, 2]]);
      await pointer(document.body, "pointerup", dayX(4));
      await wait(0);
    }
    for (const outside of [{ y: 600 }, { y: -5 }]) await drag(bar(), dayX(1), dayX(4), outside);
    await drag(bar(), dayX(1), 100);
    expect(spans()).toEqual([[1, 2]]);
    expect(api.setWeekTaskDates).not.toHaveBeenCalled();
    expect(api.setWeekTaskStatus).not.toHaveBeenCalled();
  });

  it.each([
    ["a done task", () => plain({ status: 1 })],
    ["a stopped repeat", () => recurring({ status: 1 })],
    ["a done day", () => recurring({ day_status: { "2026-10-05": 1, "2026-10-06": 1, "2026-10-07": 1 } })],
    ["a day with recorded volume", () => recurring({ volume_value: 5, repeat_days: [1], day_volume: { "2026-10-06": 2 } })],
  ])("does nothing when %s is pulled, but a click still works", async (_name, make) => {
    const isClicked = () => document.querySelector(".week-volume-pop") !== null ||
      [api.setWeekTaskStatus, api.setWeekTaskDayStatus].some((method) => method.mock.calls.length > 0);
    await render(make());
    await drag(bar(), dayX(1), dayX(1) + 30);
    expect(isClicked()).toBe(false);
    expect(q(".is-moving")).toBeNull();
    await drag(bar(), dayX(1), dayX(1) + 3);
    expect(isClicked()).toBe(true);
  });

  it("leaves the name alone: a mouse that slipped there is still a click", async () => {
    await render(plain());
    await drag(q(".week-row-title"), 50, 80);
    expect(api.setWeekTaskStatus).toHaveBeenCalledTimes(1);
  });

  it("does not tick after Esc either", async () => {
    await render(plain());
    await pointer(bar(), "pointerdown", dayX(1));
    await pointer(document.body, "pointermove", dayX(4));
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    await release(bar(), dayX(1));
    expect(api.setWeekTaskStatus).not.toHaveBeenCalled();
  });

  it("resizes by the edges, but not a clipped one or a done task", async () => {
    await render(
      plain({ end_date: "2026-10-20" }), plain({ id: 8, name: "Готова", status: 1, order_index: 1 })
    );
    expect(all("[data-grip=start]")).toHaveLength(1);
    expect(all("[data-grip=end]")).toHaveLength(0);
    expect(all(".week-bar-cut").map((el) => el.textContent)).toEqual(["›"]);
    await drag(q("[data-grip=start]"), dayX(1, 10), dayX(3));
    expect(api.setWeekTaskDates.mock.calls)
      .toEqual([[7, datesBody("2026-10-08", "2026-10-20", "2026-10-06", "2026-10-20")]]);
    await drag(all("[data-grip=bar]")[1], dayX(1), dayX(3));
    expect(api.setWeekTaskDates).toHaveBeenCalledTimes(1);
  });

  it("offers the days next to the week and drops a task that leaves it", async () => {
    await render(plain({ start_date: "2026-10-11", end_date: "2026-10-11" }));
    expect(q(".week-side-day")).toBeNull();
    await pointer(bar(), "pointerdown", dayX(6, 80)); // уже под правой колонкой
    await pointer(document.body, "pointermove", dayX(6, 84), { y: 80 });
    expect(all(".week-side-day-title").map((el) => el.textContent)).toEqual(["вс4.10", "пн12.10"]);
    expect(q(".week-side-day.is-target")).toBeNull();
    await pointer(document.body, "pointermove", PREVIOUS_SUNDAY_X);
    expect(q(".week-side-day.is-target").textContent).toContain("вс");
    await pointer(document.body, "pointermove", NEXT_MONDAY_X);
    expect(q(".week-side-day.is-target").textContent).toContain("пн");
    api.fetchWeekTasks.mockReturnValue(new Promise(() => {}));
    await release(q(".week-grid-body"), NEXT_MONDAY_X);
    expect(api.setWeekTaskDates.mock.lastCall[1]).toMatchObject({ start_date: "2026-10-12", end_date: "2026-10-12" });
    expect(q(".week-side-day")).toBeNull();
    expect(names()).toEqual([]);
  });

  it("works in the edit mode and never drags the row by a bar", async () => {
    await render(plain(), plain({ id: 8, name: "Сон", order_index: 1 }));
    await click(button("Редактирование"));
    const dragStart = async (element) => {
      await pointer(element, "pointerdown", dayX(1));
      const event = new Event("dragstart", { bubbles: true, cancelable: true });
      await act(async () => { q(".week-grid-row-wrap").dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(await dragStart(bar())).toBe(true);
    expect(q(".is-dragging")).toBeNull();
    await pointer(document.body, "pointermove", dayX(3));
    await release(bar(), dayX(3));
    expect(api.setWeekTaskDates).toHaveBeenCalledTimes(1);
    expect(form()).toBeNull();

    expect(await dragStart(q(".week-row-title"))).toBe(false);
    const fire = (index, name) => act(async () => all(".week-grid-row-wrap")[index]
      .dispatchEvent(new Event(name, { bubbles: true, cancelable: true })));
    await fire(1, "dragover");
    expect(names()).toEqual(["Сон", "Бег"]);
    await fire(1, "dragend");
    expect(api.reorderWeekTasks).toHaveBeenCalledWith([8, 7]);
  });
});

describe("a recurring task", () => {
  it("ticks only the day under the cursor on a merged bar", async () => {
    await render(recurring());
    expect(spans()).toEqual([[0, 3]]);
    const clickDay = (day) => act(async () => {
      bar().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: dayX(day) }));
    });
    await clickDay(1);
    expect(api.setWeekTaskDayStatus.mock.calls).toEqual([[7, "2026-10-06", 1]]);
    expect(spans()).toEqual([[0, 1], [1, 1], [2, 1]]);
    await act(async () => all("[data-grip=bar]")[1]
      .dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: dayX(1) })));
    expect(api.setWeekTaskDayStatus).toHaveBeenLastCalledWith(7, "2026-10-06", 0);
    expect(api.setWeekTaskWeekStatus).not.toHaveBeenCalled();
  });

  it("has bars only on the days inside its dates", async () => {
    await render(recurring({ start_date: "2026-10-06", end_date: "2026-10-06" }));
    expect(spans()).toEqual([[1, 1]]);
  });

  it("moves only the grabbed day of a merged bar, without side columns", async () => {
    await render(recurring());
    await pointer(bar(), "pointerdown", dayX(1));
    await pointer(document.body, "pointermove", dayX(5));
    expect(spans()).toEqual([[0, 1], [2, 1], [5, 1]]);
    expect(q(".week-side-day")).toBeNull();
    await release(q(".week-grid-body"), dayX(5));
    expect(api.moveWeekTaskDay.mock.calls).toEqual([[7, { from_day: "2026-10-06", to_day: "2026-10-10", week_start: WEEK }]]);
  });

  it("returns without a request from a day it already has", async () => {
    await render(recurring());
    await drag(bar(), dayX(1), dayX(2));
    expect(api.moveWeekTaskDay).not.toHaveBeenCalled();
    expect(api.setWeekTaskDayStatus).not.toHaveBeenCalled();
    expect(alerts()).toEqual([]);
    expect(spans()).toEqual([[0, 3]]);
  });
});

describe("stretching a recurring bar", () => {
  const stretch = (add, remove) => [7, { add, remove, week_start: WEEK }];
  const edge = (grip, index = 0) => all(`[data-grip=${grip}]`)[index];
  const shortWeek = () => recurring({ start_date: "2026-10-05", end_date: "2026-10-07" });
  const deferStretch = () => {
    const requests = [];
    api.setWeekTaskRepeatDays.mockImplementation((id, body) => new Promise((resolve, reject) => {
      requests.push({
        finish: () => act(async () => resolve(stretchOnServer(id, body))),
        fail: (error) => act(async () => reject(error)),
      });
    }));
    return requests;
  };

  it("adds days to the right with a preview and without side columns or a tick", async () => {
    await render(shortWeek());
    await pointer(edge("end"), "pointerdown", dayX(2, 90));
    await pointer(document.body, "pointermove", dayX(4));
    expect(spans()).toEqual([[0, 5]]);
    expect(bar().classList.contains("is-moving")).toBe(true);
    expect(q(".week-side-day")).toBeNull();
    expect(api.setWeekTaskRepeatDays).not.toHaveBeenCalled();
    await release(bar(), dayX(4));
    expect(api.setWeekTaskRepeatDays.mock.calls).toEqual([stretch(["2026-10-08", "2026-10-09"], [])]);
    expect(spans()).toEqual([[0, 5]]);
    expect(api.setWeekTaskDayStatus).not.toHaveBeenCalled();
    expect(api.moveWeekTaskDay).not.toHaveBeenCalled();
  });

  it("adds days to the left and takes days off a merged bar", async () => {
    await render(recurring({ repeat_days: [2, 3], day_status: { "2026-10-07": 0, "2026-10-08": 0 } }));
    await drag(edge("start"), dayX(2, 10), dayX(0));
    expect(api.setWeekTaskRepeatDays.mock.calls).toEqual([stretch(["2026-10-05", "2026-10-06"], [])]);
    expect(spans()).toEqual([[0, 4]]);
    await drag(edge("end"), dayX(3, 90), dayX(1));
    expect(api.setWeekTaskRepeatDays.mock.lastCall).toEqual(stretch([], ["2026-10-07", "2026-10-08"]));
    expect(spans()).toEqual([[0, 2]]);
  });

  it("passes over a done day, which has no handles itself", async () => {
    await render(recurring({ repeat_days: [0, 2], day_status: { "2026-10-05": 0, "2026-10-07": 1 } }));
    expect(all("[data-grip=start]")).toHaveLength(1);
    expect(all("[data-grip=end]")).toHaveLength(1);
    await drag(edge("end"), dayX(0, 90), dayX(2));
    expect(api.setWeekTaskRepeatDays.mock.lastCall).toEqual(stretch(["2026-10-06"], []));
    await drag(edge("end"), dayX(1, 90), dayX(3));
    expect(api.setWeekTaskRepeatDays.mock.lastCall).toEqual(stretch(["2026-10-08"], []));
    expect(spans()).toEqual([[0, 2], [2, 1], [3, 1]]);
    expect(server.get(7).day_status["2026-10-07"]).toBe(1);
  });

  it("still moves a one-day bar by its middle, also a volume one", async () => {
    await render(recurring({ repeat_days: [1], day_status: { "2026-10-06": 0 }, volume_value: 5 }));
    expect([edge("start"), edge("end")].every(Boolean)).toBe(true);
    await drag(bar(), dayX(1), dayX(4));
    expect(api.moveWeekTaskDay).toHaveBeenCalledTimes(1);
    expect(api.setWeekTaskRepeatDays).not.toHaveBeenCalled();
    await drag(edge("end"), dayX(1, 90), dayX(2));
    expect(api.setWeekTaskRepeatDays.mock.calls).toEqual([stretch(["2026-10-07"], [])]);
    expect(spans()).toEqual([[1, 1], [2, 1]]);
  });

  it("ticks an added day only after the stretch is saved", async () => {
    const requests = deferStretch();
    await render(shortWeek());
    await drag(edge("end"), dayX(2, 90), dayX(3));
    await act(async () => {
      bar().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: dayX(3) }));
    });
    expect(spans()).toEqual([[0, 3], [3, 1]]);
    expect(api.setWeekTaskDayStatus).not.toHaveBeenCalled();
    await requests[0].finish();
    expect(api.setWeekTaskDayStatus.mock.calls).toEqual([[7, "2026-10-08", 1]]);
    expect(spans()).toEqual([[0, 3], [3, 1]]);
  });

  it("returns the bar and says why on a failure", async () => {
    const requests = deferStretch();
    await render(shortWeek());
    await drag(edge("end"), dayX(2, 90), dayX(1));
    expect(spans()).toEqual([[0, 2]]);
    await requests[0].fail(new TypeError("Failed to fetch"));
    expect(spans()).toEqual([[0, 3]]);
    expect(alerts()).toEqual(["«Бег»: Не удалось изменить дни задачи"]);
  });
});

describe("touch", () => {
  const touch = { touch: true };
  const touchMove = () => {
    const event = new Event("touchmove", { bubbles: true, cancelable: true });
    bar().dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("drags after a hold and only then stops the scrolling", async () => {
    await render(plain());
    await pointer(bar(), "pointerdown", dayX(1), touch);
    expect(touchMove()).toBe(false);
    await wait(450);
    expect(touchMove()).toBe(true);
    await pointer(document.body, "pointermove", dayX(3), touch);
    await release(bar(), dayX(3), touch);
    expect(api.setWeekTaskDates).toHaveBeenCalledTimes(1);
    expect(api.setWeekTaskStatus).not.toHaveBeenCalled();
    expect(form()).toBeNull();
    expect(touchMove()).toBe(false);
  });

  it("scrolls when the finger moves before the hold", async () => {
    await render(plain());
    await pointer(bar(), "pointerdown", dayX(1), touch);
    await pointer(document.body, "pointermove", dayX(1) + 15, touch);
    await wait(600);
    expect(touchMove()).toBe(false);
    await pointer(document.body, "pointerup", dayX(3), touch);
    expect(api.setWeekTaskDates).not.toHaveBeenCalled();
    expect(form()).toBeNull();
  });

  it.each([["the bar", "[data-grip=bar]"], ["the name", ".week-row-title"]])(
    "opens the edit window on release after a hold on %s, not on the Android menu", async (_name, selector) => {
      await render(plain());
      await hold(q(selector), dayX(1));
      const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      await act(async () => { q(selector).dispatchEvent(menu); });
      expect(menu.defaultPrevented).toBe(true);
      expect(form()).toBeNull();
      await release(q(selector), dayX(1), touch);
      expect(form()).not.toBeNull();
      expect(api.setWeekTaskStatus).not.toHaveBeenCalled();
      expect(q(".is-moving")).toBeNull();
    }
  );

  it("still ticks with a short tap", async () => {
    await render(plain());
    await pointer(bar(), "pointerdown", dayX(1), touch);
    await wait(200);
    await release(bar(), dayX(1), touch);
    expect(api.setWeekTaskStatus).toHaveBeenCalledTimes(1);
  });

  it("opens the edit window of a done task, which can not be dragged", async () => {
    await render(plain({ status: 1 }));
    await hold(bar(), dayX(1));
    await pointer(document.body, "pointermove", dayX(4), touch);
    await release(bar(), dayX(4), touch);
    expect(form()).toBeNull();
    await hold(bar(), dayX(1));
    await release(bar(), dayX(1), touch);
    expect(form()).not.toBeNull();
    expect(api.setWeekTaskDates).not.toHaveBeenCalled();
  });
});

describe("a grid that scrolls under the names", () => {
  let scrollLeft;
  let frames;

  // Видно 300px из семи дней по 100px: сетка — до 500, экран чуть шире.
  beforeEach(() => {
    scrollLeft = 0;
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (callback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
    vi.spyOn(HTMLElement.prototype, "scrollLeft", "get").mockImplementation(() => scrollLeft);
    vi.spyOn(HTMLElement.prototype, "scrollLeft", "set")
      .mockImplementation((value) => { scrollLeft = Math.max(0, Math.min(400, value)); });
    HTMLElement.prototype.getBoundingClientRect.mockImplementation(function rect() {
      const box = mockRect.call(this);
      if (this.classList.contains("week-grid-excel")) return { ...box, width: 500, right: 500 };
      if (!this.classList.contains("week-grid-days-track")) return box;
      return { ...box, left: box.left - scrollLeft, right: box.right - scrollLeft };
    });
  });

  const scrollToEnd = () => act(async () => { while (frames.length) frames.shift()(); });
  const lastDates = () => {
    const { start_date, end_date } = api.setWeekTaskDates.mock.lastCall[1];
    return [start_date, end_date];
  };

  it("keeps the nearest visible day at the edge of the screen", async () => {
    await render(plain());
    await pointer(bar(), "pointerdown", dayX(1));
    await pointer(document.body, "pointermove", 515);
    expect(spans()).toEqual([[2, 2]]);
    await scrollToEnd();
    expect(spans()).toEqual([[6, 1]]);
    await release(bar(), 515);
    expect(lastDates()).toEqual(["2026-10-11", "2026-10-12"]);
  });

  it("keeps the nearest visible day over the names", async () => {
    scrollLeft = 400;
    await render(plain({ start_date: "2026-10-10", end_date: "2026-10-10" }));
    await pointer(bar(), "pointerdown", dayX(5) - 400);
    await pointer(document.body, "pointermove", 50);
    expect(spans()).toEqual([[4, 1]]);
    await scrollToEnd();
    expect(spans()).toEqual([[0, 1]]);
    await release(bar(), 50);
    expect(lastDates()).toEqual(["2026-10-05", "2026-10-05"]);
  });

  it.each([["at the edge of the grid", 495], ["beside it", 515]])(
    "enters the next week after a short rest %s", async (_name, x) => {
      await render(plain({ end_date: "2026-10-06" }));
      await pointer(bar(), "pointerdown", dayX(1));
      await pointer(document.body, "pointermove", x);
      await scrollToEnd();
      await wait(300);
      expect(spans()).toEqual([[6, 1]]);
      await wait(150);
      expect(q(".week-side-day.is-target").textContent).toContain("пн");
      await release(bar(), x);
      expect(lastDates()).toEqual(["2026-10-12", "2026-10-12"]);
    }
  );

  it("does not enter it by resting on a bar grabbed under the column", async () => {
    scrollLeft = 400;
    await render(plain({ start_date: "2026-10-11", end_date: "2026-10-11" }));
    await pointer(bar(), "pointerdown", 485);
    await pointer(document.body, "pointermove", 485, { y: 85 });
    await wait(1000);
    expect(q(".week-side-day.is-target")).toBeNull();
    expect(spans()).toEqual([[6, 1]]);
  });
});

it("opens the edit window with the right button in the view mode, but not on goals", async () => {
  fetchGoalsWeekGrid.mockResolvedValue([{ goal_id: 1, title: "Диплом", markers: [] }]);
  await render(plain());
  const menu = async (element) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
    await act(async () => { element.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  expect(await menu(q(".week-grid-row--goal"))).toBe(false);
  expect(form()).toBeNull();
  for (const selector of [".week-row-title", "[data-grip=bar]", ".week-grid-days-track"]) {
    expect(await menu(q(selector))).toBe(true);
    expect(form().querySelector('input[name="name"]').value).toBe("Бег");
    await click(button("Отмена"));
  }
});

describe("changes on a slow network", () => {
  it("sends fast drags one after another, each from the saved dates", async () => {
    const requests = deferDates();
    await render(plain());
    await drag(bar(), dayX(1), dayX(2));
    await drag(bar(), dayX(2), dayX(4));
    expect(spans()).toEqual([[4, 2]]);
    expect(requests).toHaveLength(1);
    // Перезагрузка по возврату на вкладку отвечает старыми датами.
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(spans()).toEqual([[4, 2]]);
    await requests[0].finish();
    expect(spans()).toEqual([[4, 2]]);
    expect(requests[1].body).toEqual(datesBody("2026-10-09", "2026-10-10", "2026-10-07", "2026-10-08"));
    expect(api.fetchWeekTasks).toHaveBeenCalledTimes(2);
    await requests[1].finish();
    expect(spans()).toEqual([[4, 2]]);
    expect(api.fetchWeekTasks).toHaveBeenCalledTimes(3);
  });

  it("returns the bar, says why and drops what waited for it", async () => {
    const requests = deferDates();
    await render(plain());
    await drag(bar(), dayX(1), dayX(2));
    await drag(bar(), dayX(2), dayX(4));
    await click(q(".week-row-title"));
    await requests[0].fail(new Error("Задачу уже изменили"));
    expect(spans()).toEqual([[1, 2]]);
    expect(alerts()).toEqual(["«Бег»: Задачу уже изменили"]);
    expect(requests).toHaveLength(1);
    expect(api.setWeekTaskStatus).not.toHaveBeenCalled();
    expect(api.fetchWeekTasks).toHaveBeenCalledTimes(2);
  });

  it("ticks right after a drag without sending any dates", async () => {
    const requests = deferDates();
    await render(plain());
    await drag(bar(), dayX(1), dayX(2));
    await click(bar());
    expect(names()).toEqual(["✓ Бег"]);
    expect(api.setWeekTaskStatus).not.toHaveBeenCalled();
    await requests[0].finish();
    expect(api.setWeekTaskStatus.mock.calls).toEqual([[7, 1, WEEK]]);
    expect(server.get(7)).toMatchObject({ status: 1, start_date: "2026-10-07" });
    expect(names()).toEqual(["✓ Бег"]);
  });

  it("saves the form with the dates the task has by then", async () => {
    const requests = deferDates();
    await render(plain());
    await click(button("Редактирование"));
    await drag(bar(), dayX(1), dayX(2));
    await click(q(".week-row-title"));
    await requests[0].fail(new TypeError("Failed to fetch"));
    expect(alerts()).toEqual(["«Бег»: Не удалось перенести задачу"]);
    await act(async () => form().requestSubmit());
    expect(api.updateWeekTask.mock.lastCall[1]).toMatchObject({ start_date: "2026-10-06", end_date: "2026-10-07" });
  });

  it("finishes the requests of a week that was left", async () => {
    const requests = deferDates();
    await render(plain(), plain({ id: 8, name: "Сон", order_index: 1 }));
    await drag(all("[data-grip=bar]")[0], dayX(1), dayX(2));
    await drag(all("[data-grip=bar]")[1], dayX(1), dayX(3));
    api.fetchWeekTasks.mockResolvedValue([]);
    await click(q('[aria-label="Следующая неделя"]'));
    await requests[0].finish();
    await requests[1].finish();
    expect(names()).toEqual([]);
    expect(server.get(8).start_date).toBe("2026-10-08");
    expect(api.fetchWeekTasks).toHaveBeenLastCalledWith("2026-10-12");
  });
});

describe("a change that was not saved", () => {
  const LOST = "«Бег»: Не удалось перенести задачу";
  const fail = (request) => request.fail(new TypeError("Failed to fetch"));
  const template = { id: 5, name: "Шаблон", color: "#9B7BE8", tasks: [] };
  const failedDrag = async () => {
    const requests = deferDates();
    await render(plain(), plain({ id: 8, name: "Сон", order_index: 1 }));
    await drag(bar(), dayX(1), dayX(3));
    return requests[0];
  };

  it.each([
    ["another week", () => click(q('[aria-label="Следующая неделя"]'))],
    ["a template", async () => {
      await click(button("Применить шаблон"));
      await click(q(".template-edit-btn"));
    }],
  ])("is reported over %s", async (_name, leave) => {
    api.fetchWeekTemplates.mockResolvedValue([template]);
    const request = await failedDrag();
    await leave();
    await fail(request);
    expect(alerts()).toEqual([LOST]);
  });

  it("is reported when the page is opened again, until the user has read it", async () => {
    const request = await failedDrag();
    await act(async () => root.unmount());
    await fail(request);
    root = createRoot(container);
    await render();
    expect(alerts()).toEqual([LOST]);
    await click(button("Понятно"));
    expect(alerts()).toEqual([]);
  });

  it("stays while the user drags, ticks and saves other tasks", async () => {
    const request = await failedDrag();
    await fail(request);
    await drag(all("[data-grip=bar]")[1], dayX(1), dayX(2));
    await click(all(".week-row-title")[1]);
    await click(button("Редактирование"));
    await click(all(".week-row-title")[1]);
    await act(async () => form().requestSubmit());
    expect(alerts()).toEqual([LOST]);
  });

  it("is reported for a form and a volume window closed before the answer", async () => {
    let reject;
    const hang = () => new Promise((_resolve, fail) => { reject = () => act(async () => fail(new TypeError("Failed to fetch"))); });
    api.updateWeekTask.mockImplementation(hang);
    api.logWeekTaskVolume.mockImplementation(hang);
    await render(plain({ task_type: "volume", volume_value: 5 }));
    await click(q(".week-row-title"));
    await act(async () => document.querySelector(".week-volume-pop form").requestSubmit());
    await pointer(document.body, "pointerdown", 5);
    await reject();
    expect(alerts().join()).toContain("«Бег»: Не удалось сохранить объём");

    await click(button("Редактирование"));
    await click(q(".week-row-title"));
    await act(async () => form().requestSubmit());
    await click(button("Отмена"));
    await reject();
    expect(alerts().join()).toContain("«Бег»: Не удалось сохранить задачу");
  });

  it("does not close the form opened after the one being saved", async () => {
    let finish;
    api.updateWeekTask.mockImplementation((id, body) => new Promise((resolve) => {
      finish = () => act(async () => resolve(update(id, body)));
    }));
    await render(plain());
    await click(button("Редактирование"));
    await click(q(".week-row-title"));
    await act(async () => form().requestSubmit());
    await click(button("Отмена"));
    await click(q('[aria-label="Добавить задачу"]'));
    await finish();
    expect(form()).not.toBeNull();
  });
});

describe("a request that does not come back", () => {
  it("warns that a new task or a template may be there already and rereads the week", async () => {
    api.createWeekTask.mockReturnValue(new Promise(() => {}));
    api.applyWeekTemplate.mockReturnValue(new Promise(() => {}));
    api.fetchWeekTemplates.mockResolvedValue([{ id: 5, name: "Шаблон", color: "#9B7BE8", tasks: [] }]);
    await render();
    await click(q('[aria-label="Добавить задачу"]'));
    const input = q('input[name="name"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Новая");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => form().requestSubmit());
    server.set(9, plain({ id: 9, name: "Новая" }));
    await wait(30_500);
    expect(form().querySelector('[role="alert"]').textContent).toContain("Задача могла создаться");
    expect(names()).toEqual(["Новая"]);
    await click(button("Отмена"));

    await click(button("Применить шаблон"));
    await click(button("Применить"));
    server.set(10, plain({ id: 10, name: "Из шаблона", order_index: 1 }));
    await wait(30_500);
    expect(q('.modal [role="alert"]').textContent).toContain("Шаблон мог примениться");
    expect(names()).toEqual(["Новая", "Из шаблона"]);
  });

  it("is given up after 30 seconds and does not hold the other changes", async () => {
    const requests = deferDates();
    await render(plain());
    await drag(bar(), dayX(1), dayX(3));
    await wait(29_000);
    expect(alerts()).toEqual([]);
    await wait(1_500);
    expect(spans()).toEqual([[1, 2]]);
    expect(alerts()).toEqual(["«Бег»: Сервер не ответил вовремя — попробуй ещё раз"]);
    expect(api.fetchWeekTasks).toHaveBeenCalledTimes(2);
    await click(bar());
    expect(api.setWeekTaskStatus).toHaveBeenCalledTimes(1);

    // Всё-таки дошёл: показываем то, что теперь на сервере.
    await requests[0].finish();
    expect(spans()).toEqual([[3, 2]]);
  });

  it("asks before closing the tab only while something is not saved", async () => {
    const requests = deferDates();
    const isAsked = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    vi.spyOn(Storage.prototype, "getItem").mockReturnValue("token");
    await render(plain());
    expect(isAsked()).toBe(false);
    await drag(bar(), dayX(1), dayX(3));
    expect(isAsked()).toBe(true);
    Storage.prototype.getItem.mockReturnValue(null); // вышли из аккаунта
    expect(isAsked()).toBe(false);
    await requests[0].finish();
    expect(isAsked()).toBe(false);
  });
});

it("refreshes the week when changes made before leaving the page are saved", async () => {
  const requests = deferDates();
  await render(plain());
  await drag(bar(), dayX(1), dayX(3));
  await act(async () => root.unmount());
  root = createRoot(container);
  await render();
  expect(spans()).toEqual([[1, 2]]);
  await requests[0].finish();
  expect(spans()).toEqual([[3, 2]]);
});

it("drags inside a template without any requests", async () => {
  api.fetchWeekTemplates.mockResolvedValue([{
    id: 5, name: "Шаблон", color: "#9B7BE8",
    tasks: [
      { name: "Обычная", start_offset: 1, end_offset: 2 },
      { name: "Повтор", task_type: "recurring", repeat_days: [0, 1], start_offset: 0, end_offset: 6 },
    ],
  }]);
  await render();
  await click(button("Применить шаблон"));
  await click(q(".template-edit-btn"));
  await pointer(bar(), "pointerdown", dayX(1));
  await pointer(document.body, "pointermove", dayX(6, 90));
  expect(q(".week-side-day")).toBeNull();
  await release(bar(), dayX(6, 90));
  await drag(all("[data-grip=bar]")[1], dayX(1), dayX(4));
  expect(spans()).toEqual([[5, 2], [0, 1], [4, 1]]);
  await drag(all("[data-grip=end]")[1], dayX(0, 90), dayX(1));
  expect(spans()).toEqual([[5, 2], [0, 2], [4, 1]]);
  await click(bar());
  await click(all(".task-modal-form button").at(-1));
  api.updateWeekTemplate.mockImplementation(async (id, body) => ({ ...body, id }));
  await click(button("Сохранить шаблон"));
  expect(api.updateWeekTemplate.mock.lastCall[1].tasks).toMatchObject([
    { name: "Обычная", start_offset: 5, end_offset: 6 },
    { name: "Повтор", repeat_days: [0, 1, 4], start_offset: 0, end_offset: 6 },
  ]);
  for (const method of ["setWeekTaskDates", "moveWeekTaskDay", "setWeekTaskRepeatDays", "updateWeekTask", "setWeekTaskStatus"]) {
    expect(api[method]).not.toHaveBeenCalled();
  }
});

describe("the form of a task from Sunday to Monday", () => {
  const days = () => all(".week-range-day input");
  const open = async (date) => {
    await renderAt(date, plain({ start_date: "2026-10-11", end_date: "2026-10-12" }));
    await click(button("Редактирование"));
    await click(q(".week-row-title"));
  };
  const save = async () => {
    await act(async () => form().requestSubmit());
    const { start_date, end_date } = api.updateWeekTask.mock.lastCall[1];
    return [start_date, end_date];
  };

  it.each([
    ["its first week", "2026-10-07", 6, ["2026-10-07", "2026-10-09"]],
    ["its second week", "2026-10-14", 0, ["2026-10-14", "2026-10-16"]],
  ])("keeps untouched dates and takes picked days in %s", async (_name, date, shownDay, picked) => {
    await open(date);
    expect(days()).toHaveLength(7);
    expect(days().flatMap((el, day) => (el.checked ? [day] : []))).toEqual([shownDay]);
    expect(await save()).toEqual(["2026-10-11", "2026-10-12"]);

    await click(q(".week-row-title"));
    await click(days()[2]);
    await click(days()[4]);
    expect(await save()).toEqual(picked);
  });
});
