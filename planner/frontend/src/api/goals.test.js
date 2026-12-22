import { afterEach, expect, it, vi } from "vitest";
import { createGoal, updateGoal } from "./goals";

const goal = { title: "Цель", target_date: "2027-01-01" };

function stubFetch() {
  const fetchMock = vi.fn(async (_url, { body }) => ({ ok: true, status: 200, json: async () => JSON.parse(body) }));
  vi.stubGlobal("fetch", fetchMock);
  return () => JSON.parse(fetchMock.mock.calls.at(-1)[1].body);
}

afterEach(() => vi.unstubAllGlobals());

it("sends the goal category on create and update", async () => {
  const lastBody = stubFetch();
  await createGoal({ ...goal, category_key: "study" });
  expect(lastBody()).toMatchObject({ title: "Цель", category_key: "study" });
  await updateGoal(1, { ...goal, category_key: "study" });
  expect(lastBody().category_key).toBe("study");
});

it("sends null for a goal without a category", async () => {
  const lastBody = stubFetch();
  await createGoal(goal);
  expect(lastBody().category_key).toBeNull();
});
