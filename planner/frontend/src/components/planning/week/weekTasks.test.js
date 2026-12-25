import { afterEach, describe, expect, it, vi } from "vitest";
import { parseLocalDate } from "../../../utils/dates";
import { categoriesArrayToMap } from "../../../utils/categories";
import { getWeekDays } from "./weekDates";
import {
  getDefaultCategoryKey, isTaskOverdue, isWeekTaskDone, mergeSavedWeekTask, orderAfterDrag,
  sortWeekTasks, scheduledDayIndexes,
} from "./weekTasks";

const weekDays = getWeekDays(parseLocalDate("2026-10-05"));

afterEach(() => vi.useRealTimers());

it("maps categories by key and prefers home as the default", () => {
  const map = categoriesArrayToMap([{ id: 1, key: "study", title: "Учёба", color: "#111111" }, { id: 2, key: "home", icon: "home" }]);
  expect(map.study).toEqual({ id: 1, title: "Учёба", color: "#111111", icon: "tag" });
  expect(getDefaultCategoryKey(map)).toBe("home");
  expect(getDefaultCategoryKey({ study: {} })).toBe("study");
  expect(getDefaultCategoryKey({})).toBe("");
});

it("calls only unfinished non-recurring tasks of past days overdue", () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 7, 0, 30) });
  const task = { status: 0, task_type: "normal", end_date: "2026-10-06" };
  expect(isTaskOverdue(task)).toBe(true);
  expect(isTaskOverdue({ ...task, end_date: "2026-10-07" })).toBe(false);
  expect(isTaskOverdue({ ...task, end_date: null })).toBe(false);
  expect(isTaskOverdue({ ...task, status: 1 })).toBe(false);
  expect(isTaskOverdue({ ...task, task_type: "recurring" })).toBe(false);
});

describe("isWeekTaskDone", () => {
  const recurring = {
    status: 0, task_type: "recurring", repeat_days: [0, 2], start_date: "2026-10-05", end_date: "2026-10-18",
  };

  it("needs every created day of a recurring task", () => {
    expect(isWeekTaskDone({ ...recurring, day_status: { "2026-10-05": 1, "2026-10-07": 0 } }, weekDays)).toBe(false);
    expect(isWeekTaskDone({ ...recurring, day_status: { "2026-10-05": 1, "2026-10-07": 1 } }, weekDays)).toBe(true);
    expect(isWeekTaskDone({ ...recurring, day_status: { "2026-10-07": 1 } }, weekDays)).toBe(true);
    expect(isWeekTaskDone(recurring, weekDays)).toBe(false);
    const day_status = { "2026-10-05": 0, "2026-10-07": 1 };
    expect(isWeekTaskDone({ ...recurring, start_date: "2026-10-06", day_status }, weekDays)).toBe(true);
  });

  it("uses the status of a normal or stopped task", () => {
    expect(isWeekTaskDone({ status: 1, task_type: "normal" }, weekDays)).toBe(true);
    expect(isWeekTaskDone({ status: 0, task_type: "normal", day_status: { "2026-10-05": 1 } }, weekDays)).toBe(false);
    expect(isWeekTaskDone({ ...recurring, status: 1 }, weekDays)).toBe(true);
  });
});

it("keeps the weekly progress that a save does not return", () => {
  const prev = { id: 1, day_status: { a: 1 }, day_volume: { a: 2 }, volume_done: 2 };
  expect(mergeSavedWeekTask(prev, { id: 1, task_type: "recurring", day_status: {}, volume_done: 9 }))
    .toEqual({ id: 1, task_type: "recurring", day_status: { a: 1 }, day_volume: { a: 2 }, volume_done: 2 });
  expect(mergeSavedWeekTask(prev, { id: 1, task_type: "volume", day_status: { b: 1 }, volume_done: 9 }))
    .toEqual({ id: 1, task_type: "volume", day_status: { b: 1 }, volume_done: 9 });
});

describe("row order", () => {
  const categories = { home: { title: "Дом" }, study: { title: "учёба" } };
  const tasks = [
    { id: 1, status: 1, important: true, category: "home" },
    { id: 2, status: 0, category: null },
    { id: 3, status: 0, category: "study" },
    { id: 5, status: 0, category: "home", order_index: 0 },
    { id: 4, status: 0, category: "home", order_index: 0 },
    { id: 6, status: 0, category: "study", important: true },
  ];
  const sorted = sortWeekTasks(tasks, categories, weekDays);

  it("is undone, important, category title, saved order, id", () => {
    expect(sorted.map(({ id }) => id)).toEqual([6, 4, 5, 3, 2, 1]);
    expect(tasks[0].id).toBe(1);
  });

  it("changes by dragging only inside a group", () => {
    expect([...orderAfterDrag(sorted, 5, 4, weekDays).keys()]).toEqual([6, 5, 4, 3, 2, 1]);
    expect(orderAfterDrag(sorted, 5, 3, weekDays)).toBeNull();
    expect(orderAfterDrag(sorted, 3, 6, weekDays)).toBeNull();
    expect(orderAfterDrag(sorted, 5, 99, weekDays)).toBeNull();
  });
});

it("offers volume days inside the task and on its repeat days", () => {
  const task = { task_type: "volume", start_date: "2026-10-07", end_date: "2026-10-20", repeat_days: [0] };
  expect(scheduledDayIndexes(task, weekDays)).toEqual([2, 3, 4, 5, 6]);
  expect(scheduledDayIndexes({ ...task, task_type: "recurring", repeat_days: [6, 0, 3] }, weekDays)).toEqual([3, 6]);
  expect(scheduledDayIndexes({ ...task, task_type: "recurring", repeat_days: [] }, weekDays)).toEqual([2, 3, 4, 5, 6]);
});
