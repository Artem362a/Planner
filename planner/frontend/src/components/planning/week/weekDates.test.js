import { expect, it } from "vitest";
import { addDays, formatLocalDate, getMonday, parseLocalDate } from "../../../utils/dates";
import { formatWeekLabel, getWeekDays, weekDayOffset } from "./weekDates";

it.each([
  ["2026-10-05", "2026-10-05"], // понедельник
  ["2026-10-11", "2026-10-05"], // воскресенье
  ["2026-01-01", "2025-12-29"],
])("finds the Monday of %s", (date, monday) => {
  const late = parseLocalDate(date);
  late.setHours(23, 59);
  const result = getMonday(late);
  expect(formatLocalDate(result)).toBe(monday);
  expect(result.getHours()).toBe(0);
});

it("lists seven days across a month border", () => {
  const start = parseLocalDate("2026-09-28");
  expect(getWeekDays(start).map(({ str }) => str)).toEqual([
    "2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04",
  ]);
  expect(formatWeekLabel(start)).toBe("28.09.2026 – 04.10.2026");
  expect(formatLocalDate(start)).toBe("2026-09-28");
});

it("adds days in both directions without touching the original", () => {
  const date = parseLocalDate("2026-03-01");
  expect(formatLocalDate(addDays(date, -1))).toBe("2026-02-28");
  expect(formatLocalDate(addDays(date, 31))).toBe("2026-04-01");
  expect(formatLocalDate(date)).toBe("2026-03-01");
});

it("clamps the day number to the visible week", () => {
  const start = parseLocalDate("2026-10-05");
  expect(["2026-09-01", "2026-10-05", "2026-10-09", "2026-10-11", "2026-12-01"].map((day) => weekDayOffset(day, start)))
    .toEqual([0, 0, 4, 6, 6]);
});
