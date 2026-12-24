import { describe, expect, it } from "vitest";
import {
  durationStringToMinutes,
  getPlanEnd,
  hasSameOrder,
  minutesToDurationString,
  sortTasksByTime,
  withPlanTimes,
} from "./planTimes";

const ids = (tasks) => tasks.map(({ id }) => id);

it.each([["1:05", 65], ["48:00", 2880], ["", null], ["  ", null], ["1:5", null], ["01:60", null], ["90", null]])(
  "reads the duration %j", (text, minutes) => { expect(durationStringToMinutes(text)).toBe(minutes); }
);

it.each([[65, "1:05"], [630, "10:30"], [0, "0:00"], [null, ""], [undefined, ""], ["x", ""]])(
  "writes the duration %j", (minutes, text) => { expect(minutesToDurationString(minutes)).toBe(text); }
);

describe("withPlanTimes", () => {
  it("counts from the start of the day and from fixed times, past midnight too", () => {
    const planned = withPlanTimes([
      { id: 1, duration_min: 30 },
      { id: 2, duration_min: null },
      { id: 3, duration_min: 120, start_time: "23:00:00" },
      { id: 4, duration_min: 15 },
      { id: 5, duration_min: 15, start_time: "02:00", start_day_offset: 1 },
    ], "06:00");
    expect(planned.map((task) => [task.computed_start_time, task.computed_end_time])).toEqual([
      ["06:00", "06:30"], ["06:30", "06:30"], ["23:00", "25:00"], ["25:00", "25:15"], ["26:00", "26:15"],
    ]);
    expect(planned.some((task) => task.has_time_conflict)).toBe(false);
    expect(getPlanEnd(planned, "06:00")).toBe(26 * 60 + 15);
  });

  it("marks a fixed task that starts before any earlier one has ended", () => {
    const planned = withPlanTimes([
      { id: 1, duration_min: 300 },
      { id: 2, duration_min: 10, start_time: "07:00" },
      { id: 3, duration_min: 10, start_time: "08:00" },
      { id: 4, duration_min: 10, start_time: "11:00" },
    ], "06:00");
    expect(planned.map((task) => task.has_time_conflict)).toEqual([false, true, true, false]);
  });
});

it("sorts by start time and puts a fixed task before a floating one that starts together with it", () => {
  const tasks = [
    { id: 1, duration_min: 60 },
    { id: 2, duration_min: 60 },
    { id: 3, duration_min: 60, start_time: "07:00" },
    { id: 4, duration_min: 60, start_time: "06:30" },
  ];
  const sorted = sortTasksByTime(tasks, "06:00");
  expect(ids(sorted)).toEqual([1, 4, 3, 2]);
  expect(hasSameOrder(sorted, tasks)).toBe(false);
  expect(hasSameOrder(tasks, [...tasks])).toBe(true);
});
