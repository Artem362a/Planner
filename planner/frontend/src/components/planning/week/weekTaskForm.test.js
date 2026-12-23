import { describe, expect, it } from "vitest";
import { parseLocalDate } from "../../../utils/dates";
import { emptyTaskForm, formToTaskBody, pickRangeDay, taskToForm, toggleRepeatDay } from "./weekTaskForm";

const weekStart = parseLocalDate("2026-10-05");
const task = {
  id: 7, name: "Бег", category: "sport", important: true, status: 1, task_type: "normal", repeat_days: [],
  volume_value: null, volume_unit: null, subtasks: [{ id: 1, title: "a", done: true }],
  start_date: "2026-10-01", end_date: "2026-10-08",
};

it("returns an untouched task unchanged", () => {
  const recurring = { ...task, task_type: "recurring", repeat_days: [1], volume_value: 5, volume_unit: "км", subtasks: [] };
  const volume = { ...recurring, task_type: "volume", repeat_days: [] };
  for (const source of [task, recurring, volume]) {
    const body = formToTaskBody(taskToForm(source, weekStart, "home"), weekStart, source);
    expect({ ...source, ...body }).toEqual(source);
  }
});

it("shows only the visible part of a longer task", () => {
  expect(taskToForm(task, weekStart, "home")).toMatchObject({ startOffset: 0, endOffset: 3, category: "sport" });
  expect(taskToForm({ ...task, category: null }, weekStart, "home").category).toBe("home");
});

it("picks one day first, then a range in either direction", () => {
  const one = pickRangeDay(emptyTaskForm(), 4);
  expect(one).toMatchObject({ startOffset: 4, endOffset: 4, rangeAnchor: 4, rangeTouched: true });
  expect(pickRangeDay(one, 1)).toMatchObject({ startOffset: 1, endOffset: 4, rangeAnchor: null });
  expect(pickRangeDay(one, 6)).toMatchObject({ startOffset: 4, endOffset: 6, rangeAnchor: null });
  const fromMonday = pickRangeDay(emptyTaskForm(), 0);
  expect(pickRangeDay(fromMonday, 2)).toMatchObject({ startOffset: 0, endOffset: 2 });
});

it("keeps repeat days sorted", () => {
  const form = [4, 0, 2].reduce(toggleRepeatDay, emptyTaskForm());
  expect(form.repeatDays).toEqual([0, 2, 4]);
  expect(toggleRepeatDay(form, 2).repeatDays).toEqual([0, 4]);
});

describe("formToTaskBody", () => {
  const form = { ...emptyTaskForm(), name: " Новая " };

  it("describes a new task of the visible week", () => {
    expect(formToTaskBody({ ...form, startOffset: 2, endOffset: 6 }, weekStart, null)).toEqual({
      name: "Новая", start_date: "2026-10-07", end_date: "2026-10-11", category: null, important: false, status: 0,
      task_type: "normal", repeat_days: [], volume_value: null, volume_unit: null, subtasks: [],
    });
  });

  it("takes the picked days or a changed type over the old dates", () => {
    const edited = taskToForm(task, weekStart, "home");
    expect(formToTaskBody(pickRangeDay(edited, 5), weekStart, task))
      .toMatchObject({ start_date: "2026-10-10", end_date: "2026-10-10" });
    expect(formToTaskBody({ ...edited, taskType: "recurring" }, weekStart, task))
      .toMatchObject({ start_date: "2026-10-05", end_date: "2026-10-11" });
  });

  it("drops what does not belong to the chosen type", () => {
    const filled = { ...form, repeatDays: [1], volumeValue: "12", volumeUnit: "  ", subtasks: [{ id: 1 }] };
    expect(formToTaskBody(filled, weekStart, null))
      .toMatchObject({ task_type: "normal", repeat_days: [], volume_value: null, subtasks: [{ id: 1 }] });
    expect(formToTaskBody({ ...filled, isVolume: true }, weekStart, null))
      .toMatchObject({ task_type: "volume", repeat_days: [], volume_value: 12, volume_unit: null, subtasks: [] });
    expect(formToTaskBody({ ...filled, isVolume: true, taskType: "recurring" }, weekStart, null))
      .toMatchObject({ task_type: "recurring", repeat_days: [1], volume_value: 12 });
  });
});
