import { describe, expect, it } from "vitest";
import { withPlanTimes } from "../planTimes";
import {
  createEmptyForm,
  findOverlappingFixedTask,
  findShiftForInsert,
  getFloatingStart,
  previewFormTime,
  readFormTime,
  taskToForm,
} from "./taskForm";

const plannedTasks = withPlanTimes([
  { id: 1, duration_min: 60 },
  { id: 2, duration_min: 30 },
  { id: 3, duration_min: 60, start_time: "09:00" },
], "06:00");
const position = { plannedTasks, dayStartTime: "06:00", editingTaskId: null, insertBeforeId: null };
const range = (start_time, end_time, start_day_offset = 0) => ({ start_time, end_time, start_day_offset });

it("offers the home category, or the first one when there is no such", () => {
  expect(createEmptyForm({ work: {}, home: {} }, 5)).toMatchObject({ category: "home", remind_lead: 5 });
  expect(createEmptyForm({ work: {} }, 5).category).toBe("work");
  expect(createEmptyForm({}, 5).category).toBe("");
});

it("fills the form with an interval or a duration", () => {
  expect(taskToForm({ title: "Сон", start_time: "23:00:00", duration_min: 120, remind_lead_min: 0 }, {}, 10))
    .toMatchObject({ start_time: "23:00", end_time: "01:00", duration: "", remind: true, remind_lead: 0 });
  expect(taskToForm({ title: "Обед", start_time: null, duration_min: 45, remind_lead_min: null }, {}, 10))
    .toMatchObject({ start_time: "", end_time: "", duration: "00:45", remind: false, remind_lead: 10 });
});

describe("readFormTime", () => {
  it.each([
    [{ duration: "01:30" }, "duration", { startTime: "", startDayOffset: 0, durationMin: 90 }],
    [{ duration: "" }, "duration", { startTime: "", startDayOffset: 0, durationMin: null }],
    [range("22:00", "01:00"), "range", { startTime: "22:00", startDayOffset: 0, durationMin: 180 }],
    [range("01:00", "02:00", 1), "range", { startTime: "01:00", startDayOffset: 1, durationMin: 60 }],
    [range("10:00", "10:00"), "range", { startTime: "10:00", startDayOffset: 0, durationMin: 1440 }],
  ])("reads %j as %s", (form, mode, expected) => { expect(readFormTime(form, mode)).toEqual(expected); });

  it("says what is missing", () => {
    expect(readFormTime({ duration: "1" }, "duration").error).toContain("ЧЧ:ММ");
    expect(readFormTime(range("10:00", ""), "range").error).toBe("Укажите время начала и конца");
  });
});

it.each([
  ["in its place", { editingTaskId: 2 }, 7 * 60],
  ["before the first task", { insertBeforeId: 1 }, 6 * 60],
  ["before another task", { insertBeforeId: 3 }, 7 * 60 + 30],
  ["at the end", {}, 10 * 60],
  ["in an empty plan", { plannedTasks: [] }, 6 * 60],
])("starts a task without a fixed time %s", (_name, over, start) => {
  expect(getFloatingStart({ ...position, ...over })).toBe(start);
});

describe("previewFormTime", () => {
  const nextDayTasks = [{ id: 9, timeline_start_min: 1440 + 60, timeline_end_min: 1440 + 120 }];
  const preview = (form, timeMode = "range") => previewFormTime({ form, timeMode, nextDayTasks, ...position });

  it("waits for a complete time", () => {
    expect(preview(range("10:00", ""))).toBeNull();
    expect(preview({ duration: "" }, "duration")).toBeNull();
  });

  it("warns about midnight and tasks of the next day", () => {
    expect(preview(range("22:00", "00:00"))).toMatchObject({ crossesMidnight: false, nextDayConflicts: [] });
    expect(preview(range("22:00", "01:00"))).toMatchObject({ crossesMidnight: true, nextDayConflicts: [] });
    expect(preview(range("22:00", "01:01")).nextDayConflicts).toEqual(nextDayTasks);
  });

  it("limits the plan to 48 hours from the start of the day", () => {
    expect(preview({ duration: "44:00" }, "duration").exceedsLimit).toBe(false);
    expect(preview({ duration: "44:01" }, "duration").exceedsLimit).toBe(true);
  });
});

describe("findOverlappingFixedTask", () => {
  const find = (start, durationMin, exceptId = null) =>
    findOverlappingFixedTask(plannedTasks, { start, durationMin, exceptId })?.id;

  it("looks only at fixed tasks and lets neighbours touch", () => {
    expect(find(6 * 60, 60)).toBeUndefined();
    expect(find(8 * 60, 60)).toBeUndefined();
    expect(find(10 * 60, 60)).toBeUndefined();
    expect(find(9 * 60 + 59, 60)).toBe(3);
    expect(find(9 * 60, null)).toBe(3);
    expect(find(9 * 60, 60, 3)).toBeUndefined();
  });
});

describe("findShiftForInsert", () => {
  const find = (durationMin, insertBeforeId) =>
    findShiftForInsert({ plannedTasks, dayStartTime: "06:00", insertBeforeId, durationMin });

  it("moves the nearest fixed task only when the new one reaches it", () => {
    expect(find(90, 3)).toBeNull();
    expect(find(91, 3)).toMatchObject({ task: { id: 3 }, start: "09:01", dayOffset: 0 });
    expect(find(20 * 60, 1)).toMatchObject({ task: { id: 3 }, start: "02:00", dayOffset: 1 });
    expect(find(600, 77)).toBeNull();
  });
});
