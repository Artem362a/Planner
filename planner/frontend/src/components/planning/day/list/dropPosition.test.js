import { expect, it } from "vitest";
import { getDropPosition } from "./dropPosition";

const tasks = [1, 2, 3, 4].map((id) => ({ id }));
const at = (movingIds, targetId, pointerY) =>
  getDropPosition({ tasks, movingIds, targetId, targetRect: { top: 100, height: 40 }, pointerY });

it.each([
  ["up to a row above only over its upper half", [3], 1, 110, "before"],
  ["not yet up", [3], 1, 130, null],
  ["down to a row below only over its lower half", [1], 3, 130, "after"],
  ["not yet down", [1], 3, 110, null],
  ["to either side of a row between moved ones", [1, 3], 2, 110, "before"],
  ["to either side of a row between moved ones", [1, 3], 2, 130, "after"],
  ["nowhere over a moved row", [1, 2], 2, 110, undefined],
  ["nowhere over an unknown row", [1], 9, 110, undefined],
])("moves %s", (_name, movingIds, targetId, pointerY, expected) => {
  expect(at(movingIds, targetId, pointerY)).toBe(expected);
});
