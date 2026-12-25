import { describe, expect, it } from "vitest";
import { getRepeatDayVolumes, getRepeatSegments, getTaskProgress } from "./weekTaskBars";
import { parseLocalDate } from "../../../utils/dates";
import { getWeekDays } from "./weekDates";
import { hexToRgba } from "../../../utils/colors";

const weekDays = getWeekDays(parseLocalDate("2026-10-05"));

it("converts hex colors, falling back to grey", () => {
  expect(hexToRgba("#102030", 0.2)).toBe("rgba(16, 32, 48, 0.2)");
  expect(hexToRgba("#fa0", 1)).toBe("rgba(255, 170, 0, 1)");
  expect(hexToRgba("", 0.5)).toBe("rgba(187, 187, 187, 0.5)");
  expect(hexToRgba("nope", 0.5)).toBe("rgba(187, 187, 187, 0.5)");
});

it("measures volume or subtasks", () => {
  expect(getTaskProgress({ task_type: "normal", subtasks: [] })).toBeNull();
  expect(getTaskProgress({ task_type: "normal", subtasks: [{ done: true }, {}, {}, {}] }))
    .toEqual({ share: 0.25, title: "Выполнено 1 из 4 подзадач" });
  expect(getTaskProgress({ task_type: "volume", volume_value: 10, volume_done: 15 }))
    .toEqual({ share: 1, title: "Сделано 15 из 10" });
});

describe("a recurring task", () => {
  const dates = { start_date: "2026-10-05", end_date: "2026-10-11" };
  const task = { ...dates, status: 0, repeat_days: [5, "1", 0, 1, 2] };

  it("joins neighbour days with the same status", () => {
    expect(getRepeatSegments({ ...task, day_status: { "2026-10-05": 1, "2026-10-06": 1 } }, weekDays)).toEqual([
      { start: 0, end: 1, done: true }, { start: 2, end: 2, done: false }, { start: 5, end: 5, done: false },
    ]);
    expect(getRepeatSegments({ ...task, status: 1 }, weekDays)).toEqual([
      { start: 0, end: 2, done: true }, { start: 5, end: 5, done: true },
    ]);
    expect(getRepeatSegments({ ...dates, status: 0 }, weekDays)).toEqual([]);
  });

  it("has no bars outside its dates", () => {
    const short = { ...task, start_date: "2026-10-06", end_date: "2026-10-07" };
    expect(getRepeatSegments(short, weekDays)).toEqual([{ start: 1, end: 2, done: false }]);
    expect(getRepeatDayVolumes({ ...short, volume_value: 4 }, weekDays).map(({ dayIndex }) => dayIndex)).toEqual([1, 2]);
  });

  it("splits the weekly volume between the days created this week", () => {
    const volume = {
      ...dates, status: 0, repeat_days: [0, 2, 4], volume_value: 6,
      day_status: { "2026-10-07": 0, "2026-10-09": 1 }, day_volume: { "2026-10-07": 1 },
    };
    expect(getRepeatDayVolumes(volume, weekDays)).toEqual([
      { dayIndex: 0, amount: 0, share: 0 },
      { dayIndex: 2, amount: 1, share: 1 / 3 },
      { dayIndex: 4, amount: 0, share: 1 }, // отмечен целиком, без числа
    ]);
  });
});
