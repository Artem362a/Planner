import { describe, expect, it } from "vitest";
import { parseLocalDate } from "../../../utils/dates";
import { applyDragChange, canDrag, columnAt, dayAt, dragChange, movingPart, visibleRange } from "./weekDrag";

const weekStart = parseLocalDate("2026-10-05");
const plain = { id: 1, task_type: "normal", status: 0, start_date: "2026-10-06", end_date: "2026-10-08" };
const recurring = {
  id: 2, task_type: "recurring", status: 0, repeat_days: [0, 1, 4], start_date: "2026-10-05", end_date: "2026-10-09",
  day_status: { "2026-10-05": 1, "2026-10-06": 0, "2026-10-09": 0 },
};
const drop = (task, grip, from, day, options) => dragChange(task, { grip, from, day }, weekStart, options);
const dates = (start_date, end_date) => ({ type: "dates", start_date, end_date });

it("clips a range to the shown week", () => {
  expect(visibleRange({ start: 1, end: 3 })).toEqual({ start: 1, end: 3, cutLeft: false, cutRight: false });
  expect(visibleRange({ start: -2, end: 9 })).toEqual({ start: 0, end: 6, cutLeft: true, cutRight: true });
  expect(visibleRange({ start: 7, end: 8 })).toBeNull();
  expect(visibleRange({ start: -3, end: -1 })).toBeNull();
});

describe("the day under the pointer", () => {
  const area = { track: { left: 200, width: 700 }, visibleLeft: 200, visibleRight: 900 };

  it("is a column of the week", () => {
    expect(columnAt(250, area.track)).toBe(0);
    expect(columnAt(5000, area.track)).toBe(6);
    expect(columnAt(10, { left: 0, width: 0 })).toBeNull();
    expect([200, 299, 300, 899].map((x) => dayAt(x, area, false))).toEqual([0, 0, 1, 6]);
    expect([199, 901].map((x) => dayAt(x, area, false))).toEqual([null, null]);
  });

  it("is a day of the next or previous week over the side columns", () => {
    expect([165, 166, 199, 200].map((x) => dayAt(x, area, true))).toEqual([null, -1, -1, 0]);
    expect([875, 876, 910, 911].map((x) => dayAt(x, area, true))).toEqual([6, 7, 7, null]);
  });

  it("has no side columns until the grid is scrolled to them", () => {
    const middle = { track: { left: 100, width: 700 }, visibleLeft: 200, visibleRight: 500 };
    expect(dayAt(190, middle, true)).toBe(1);
    expect(dayAt(495, middle, true)).toBe(3);
  });

  it("is the nearest visible day beside a grid that scrolls or has just scrolled there", () => {
    const middle = { track: { left: 100, width: 700 }, visibleLeft: 200, visibleRight: 500 };
    expect([20, 515].map((x) => dayAt(x, middle, false))).toEqual([1, 3]);
    const atStart = { ...middle, track: { left: 200, width: 700 } };
    expect([0, -1, 1].map((scrolled) => dayAt(20, atStart, true, scrolled))).toEqual([null, 0, null]);
    const atEnd = { ...middle, track: { left: -200, width: 700 } };
    expect([0, 1, -1].map((scrolled) => dayAt(515, atEnd, false, scrolled))).toEqual([null, 6, null]);
    expect(dayAt(515, atEnd, true, 1)).toBe(7); // за «пн» до края экрана больше ничего нет
  });
});

describe("a plain task", () => {
  it("moves as a whole, also over the edge of the week", () => {
    expect(drop(plain, "bar", 2, 4)).toEqual(dates("2026-10-08", "2026-10-10"));
    expect(drop(plain, "bar", 1, 7)).toEqual(dates("2026-10-12", "2026-10-14"));
    expect(drop(plain, "bar", 3, -1)).toEqual(dates("2026-10-02", "2026-10-04"));
    const clipped = { ...plain, start_date: "2026-10-01" };
    expect(drop(clipped, "bar", 0, 1)).toEqual(dates("2026-10-02", "2026-10-09"));
  });

  it("stays when nothing changes or it is dropped outside", () => {
    expect(drop(plain, "bar", 2, 2)).toBeNull();
    expect(drop(plain, "bar", 2, null)).toBeNull();
    expect(drop(plain, "end", 3, 3)).toBeNull();
  });

  it("changes one edge and keeps at least one day", () => {
    expect(drop(plain, "start", 1, -1)).toEqual(dates("2026-10-04", "2026-10-08"));
    expect(drop(plain, "start", 1, 6)).toEqual(dates("2026-10-08", "2026-10-08"));
    expect(drop(plain, "end", 3, 7)).toEqual(dates("2026-10-06", "2026-10-12"));
    expect(drop(plain, "end", 3, 0)).toEqual(dates("2026-10-06", "2026-10-06"));
  });

  it("stays inside Mon-Sun in a template", () => {
    expect(drop(plain, "bar", 1, 6, { insideWeek: true })).toEqual(dates("2026-10-09", "2026-10-11"));
    expect(drop(plain, "bar", 3, 0, { insideWeek: true })).toEqual(dates("2026-10-05", "2026-10-07"));
  });

  it("keeps calendar days across a clock change", () => {
    const march = { ...plain, start_date: "2026-03-28", end_date: "2026-03-28" };
    expect(dragChange(march, { grip: "bar", from: 5, day: 7 }, parseLocalDate("2026-03-23")))
      .toEqual(dates("2026-03-30", "2026-03-30"));
  });

  it("can not be dragged once done", () => {
    expect(canDrag({ ...plain, status: 1 }, "bar", 1, weekStart)).toBe(false);
  });
});

describe("a recurring task", () => {
  it("moves one open day to a free one", () => {
    expect(drop(recurring, "bar", 1, 6)).toEqual({ type: "day", from: 1, to: 6 });
    expect([0, 4, -1, 7].map((day) => drop(recurring, "bar", 1, day))).toEqual([null, null, null, null]);
    expect(drop({ ...recurring, day_status: { "2026-10-08": 0 } }, "bar", 1, 3)).toBeNull();
  });

  it("does not let go of days that must stay", () => {
    const can = (changes, day = 1, grip = "bar") => canDrag({ ...recurring, ...changes }, grip, day, weekStart);
    expect(can({})).toBe(true);
    expect(can({}, 0)).toBe(false); // закрыт
    expect(can({}, 2)).toBe(false); // не день повтора
    expect(can({ status: 1 })).toBe(false);
    expect(can({ day_volume: { "2026-10-06": 2 } })).toBe(false);
    expect(can({ day_volume: { "2026-10-06": 2 } }, 1, "end")).toBe(true); // сам день остаётся
    expect(can({}, 0, "start")).toBe(false);
    expect(can({ status: 1 }, 1, "end")).toBe(false);
    expect(can({ end_date: "2026-10-12" }, 1, "end")).toBe(false);
    expect(can({ end_date: "2026-10-12" })).toBe(false);
    expect(can({ start_date: "2026-10-07" })).toBe(false); // день повтора до начала задачи
  });

  it("widens the dates and never brings other days to life", () => {
    const short = { ...recurring, repeat_days: [0, 1, 3, 5], start_date: "2026-10-06", end_date: "2026-10-08" };
    const moved = applyDragChange(short, { type: "day", from: 1, to: 6 }, weekStart);
    expect(moved).toMatchObject({ repeat_days: [3, 6], start_date: "2026-10-06", end_date: "2026-10-11" });
    expect(moved.day_status).toEqual({ "2026-10-05": 1, "2026-10-09": 0, "2026-10-11": 0 });
    expect(applyDragChange(moved, { type: "day", from: 1, to: 6 }, weekStart)).toEqual(moved);
  });
});

describe("stretching a recurring task", () => {
  // Вт–чт открыты и слиты в одну полоску, сб закрыта.
  const merged = {
    ...recurring, repeat_days: [1, 2, 3, 5], end_date: "2026-10-10",
    day_status: { "2026-10-06": 0, "2026-10-07": 0, "2026-10-08": 0, "2026-10-10": 1 },
  };
  const repeat = (add, remove = []) => ({ type: "repeat", add, remove });

  it("adds days on either side and passes over those it has", () => {
    expect(drop(merged, "end", 3, 4)).toEqual(repeat([4]));
    expect(drop(merged, "end", 3, 5)).toEqual(repeat([4]));
    expect(drop(merged, "end", 3, 6)).toEqual(repeat([4, 6]));
    expect(drop(merged, "start", 1, 0)).toEqual(repeat([0]));
    expect(drop({ ...recurring, day_status: {} }, "start", 4, 0)).toEqual(repeat([2, 3]));
  });

  it("removes days from the edge but never the whole bar", () => {
    expect(drop(merged, "end", 3, 2)).toEqual(repeat([], [3]));
    expect(drop(merged, "end", 3, 0)).toEqual(repeat([], [2, 3]));
    expect(drop(merged, "start", 1, 6)).toEqual(repeat([], [1, 2]));
    expect(drop(recurring, "end", 1, 0)).toBeNull(); // пн закрыт, вт — вся полоска
  });

  it("stays inside Mon-Sun and changes nothing on the same day or outside", () => {
    expect(drop(merged, "end", 3, 9)).toEqual(repeat([4, 6]));
    expect(drop(merged, "start", 1, -3)).toEqual(repeat([0]));
    expect([3, null].map((day) => drop(merged, "end", 3, day))).toEqual([null, null]);
  });

  it("keeps days with recorded volume", () => {
    expect(drop({ ...merged, day_volume: { "2026-10-07": 4 } }, "end", 3, 1)).toEqual(repeat([], [3]));
    const volume = { ...merged, volume_value: 10, day_volume: { "2026-10-07": 4 } };
    expect(drop(volume, "end", 2, 1)).toBeNull(); // с объёмом полоска — один день
    expect(drop(volume, "end", 2, 4)).toEqual(repeat([4]));
  });

  it("widens the dates, never shrinks them and never touches other days", () => {
    const added = applyDragChange({ ...merged, repeat_days: [0, 1, 2, 3, 5], start_date: "2026-10-06" }, repeat([6]), weekStart);
    expect(added).toMatchObject({ repeat_days: [1, 2, 3, 5, 6], start_date: "2026-10-06", end_date: "2026-10-11" });
    expect(added.day_status).toEqual({ ...merged.day_status, "2026-10-11": 0 });
    expect(applyDragChange(added, repeat([6]), weekStart)).toEqual(added);

    const removed = applyDragChange(merged, repeat([], [1, 2]), weekStart);
    expect(removed).toMatchObject({ repeat_days: [3, 5], start_date: "2026-10-05", end_date: "2026-10-10" });
    expect(removed.day_status).toEqual({ "2026-10-08": 0, "2026-10-10": 1 });
  });

  it("shows a closed day the form had taken out as closed", () => {
    const hidden = { ...merged, repeat_days: [1, 2, 3] };
    expect(applyDragChange(hidden, drop(hidden, "end", 3, 5), weekStart)).toMatchObject({
      repeat_days: [1, 2, 3, 4, 5], day_status: { "2026-10-09": 0, "2026-10-10": 1 },
    });
  });

  it("highlights the bar by the edge that stays", () => {
    const part = (grip, from) => movingPart(merged, { grip, from }, null, weekStart);
    expect(part("end", 3)).toEqual({ day: 1, isAlone: false });
    expect(part("start", 1)).toEqual({ day: 3, isAlone: false });
    expect(part("bar", 2)).toEqual({ day: 2, isAlone: true });
  });
});
