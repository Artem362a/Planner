import { describe, expect, it } from "vitest";
import { withPlanTimes } from "../planTimes";
import {
  buildTimelineItems,
  buildTimelineScale,
  getDayBoundaries,
  getNowMarker,
  getTimelineHours,
  minuteToY,
} from "./timelineLayout";

const START = "06:00";
const task = (id, duration_min, start_time = null) => ({ id, title: `T${id}`, duration_min, start_time });
const layout = (tasks, { endMinute = 23 * 60, expandedGroupId = null } = {}) => {
  const planned = withPlanTimes(tasks, START);
  const scale = buildTimelineScale(planned, { startMinute: 360, endMinute, expandedGroupId });
  return { scale, items: buildTimelineItems(planned, scale, expandedGroupId) };
};
const shape = (items) =>
  items.map((item) =>
    item.type === "group"
      ? item.tasks.map(({ id }) => id)
      : { task: item.task.id, before: item.before.map(({ id }) => id), after: item.after.map(({ id }) => id) }
  );

describe("getTimelineHours", () => {
  it("starts at the first full hour of the day and lasts at least until 23:00", () => {
    const hours = getTimelineHours([], "06:30");
    expect([hours[0], hours.at(-1)]).toEqual([7 * 60, 23 * 60]);
  });

  it("follows a plan that ends on the next day", () => {
    expect(getTimelineHours(withPlanTimes([task(1, 125, "23:30")], START), START).at(-1)).toBe(26 * 60);
  });
});

it("finds every midnight inside the timeline", () => {
  expect(getDayBoundaries(360, 1439)).toEqual([]);
  expect(getDayBoundaries(0, 2880)).toEqual([{ minute: 1440, dayOffset: 1 }, { minute: 2880, dayOffset: 2 }]);
});

describe("buildTimelineScale", () => {
  it("keeps an hour at the same height until a short task stretches it", () => {
    const { scale } = layout([task(1, 60), task(2, 5), task(3, 60)]);
    expect(minuteToY(scale, 420)).toBe(88);
    expect(minuteToY(scale, 425)).toBe(88 + 48);
    expect(minuteToY(scale, 485)).toBeCloseTo(88 + 48 + 88);
  });

  it("stays inside its ends", () => {
    const { scale } = layout([], { endMinute: 420 });
    expect(scale.height).toBe(88);
    expect(minuteToY(scale, 0)).toBe(0);
    expect(minuteToY(scale, 5000)).toBe(88);
  });

  it("does not go back when tasks overlap", () => {
    const { scale } = layout([task(1, 120), task(2, 60, "06:30")]);
    const ys = scale.points.map(({ y }) => y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
  });
});

describe("buildTimelineItems", () => {
  it.each([
    ["a small task goes to the next one", [task(1, 60), task(2, 10), task(3, 60)],
      [{ task: 1, before: [], after: [] }, { task: 3, before: [2], after: [] }]],
    ["a far next task leaves it to the previous one", [task(1, 60), task(2, 10), task(3, 60, "12:00")],
      [{ task: 1, before: [], after: [2] }, { task: 3, before: [], after: [] }]],
    ["a pair goes to the neighbour as one group", [task(1, 60), task(2, 10), task(3, 10)],
      [{ task: 1, before: [], after: ["small-2-3"] }]],
    ["a lonely small task has its own block", [task(1, 10)], [{ task: 1, before: [], after: [] }]],
    ["a lonely pair is a group", [task(1, 10), task(2, 10)], [[1, 2]]],
    ["three small tasks are a group", [task(1, 10), task(2, 20), task(3, 0), task(4, 21)],
      [[1, 2, 3], { task: 4, before: [], after: [] }]],
    ["nothing is attached to a group", [task(1, 5), task(2, 5), task(3, 5), task(4, 60), task(5, 5)],
      [[1, 2, 3], { task: 4, before: [], after: [5] }]],
  ])("%s", (_name, tasks, expected) => {
    expect(shape(layout(tasks).items)).toEqual(expected);
  });

  it("gives every attached row room", () => {
    const [item] = layout([task(1, 21), task(2, 1)]).items;
    expect(item.height).toBeGreaterThanOrEqual(48 + 24);
  });

  it("opens a group up to its maximal height", () => {
    const group = (size) => Array.from({ length: size }, (_, index) => task(index + 1, 5));
    expect(layout(group(3)).items[0].height).toBe(60);
    expect(layout(group(3), { expandedGroupId: "small-1-3" }).items[0].height).toBe(60 + 34 + 90);
    expect(layout(group(9), { expandedGroupId: "small-1-9" }).items[0].height).toBe(60 + 260);
  });
});

it("shows the current time only inside the plan", () => {
  const { scale } = layout([]);
  const range = { startMinute: 360, endMinute: 1380 };
  const day = new Date(2026, 9, 9);
  expect(getNowMarker(new Date(2026, 9, 9, 7, 0), day, scale, range)).toEqual({ top: 88, label: "07:00" });
  expect(getNowMarker(new Date(2026, 9, 9, 5, 59), day, scale, range)).toBeNull();
  expect(getNowMarker(new Date(2026, 9, 10, 7, 0), day, scale, range)).toBeNull();
  expect(getNowMarker(new Date(2026, 9, 10, 1, 0), day, scale, { startMinute: 360, endMinute: 1560 })).not.toBeNull();
});
