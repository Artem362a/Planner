import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DayPlanFull from "./DayPlanFull";
import { fetchDayNote, saveDayNote } from "../../../api/tasks";

vi.mock("../../../api/tasks", async (importOriginal) => ({
  ...(await importOriginal()),
  fetchDayTasks: vi.fn().mockResolvedValue([]),
  fetchDaySettings: vi.fn().mockResolvedValue({ start_time: "06:00" }),
  fetchCategories: vi.fn().mockResolvedValue([]),
  fetchDayNote: vi.fn(),
  saveDayNote: vi.fn(),
}));
vi.mock("../../goals/DayGoalsPanel", () => ({ default: () => null }));

const A = "2026-10-09";
const B = "2026-10-10";
let root, container, consoleError;
const render = (day) =>
  act(async () => root.render(<DayPlanFull selectedDate={new Date(`${day}T00:00:00`)} />));
const field = () => container.querySelector('textarea[placeholder^="Мысли"]');
// A real user cannot type into a missing or disabled field.
const type = async (text) => {
  const el = field();
  if (!el || el.disabled || el.readOnly) return false;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return true;
};
const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(3000); });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  // Unsaved texts outlive the component within one login.
  localStorage.setItem("access_token", crypto.randomUUID());
  fetchDayNote.mockReset().mockImplementation(async (day) => ({ text: `note ${day}` }));
  saveDayNote.mockReset().mockResolvedValue({ ok: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  vi.useRealTimers();
  consoleError.mockRestore();
  vi.unstubAllGlobals();
});

it("saves a plain edit to its own day", async () => {
  await render(A);
  expect(await type("typed on A")).toBe(true);
  await wait();
  expect(saveDayNote).toHaveBeenCalledWith(A, "typed on A");
});

it("keeps day A's pending text when day B is edited within the debounce", async () => {
  await render(A);
  expect(await type("typed on A")).toBe(true);
  await render(B);
  expect(await type("typed on B")).toBe(true);
  await wait();
  expect(saveDayNote).toHaveBeenCalledWith(B, "typed on B");
  expect(saveDayNote).toHaveBeenCalledWith(A, "typed on A");
});

it("does not save day A's text into day B while B's note is loading", async () => {
  const b = deferred();
  fetchDayNote.mockImplementation((day) => (day === B ? b.promise : Promise.resolve({ text: "A text" })));
  await render(A);
  await render(B);
  expect(field()?.value ?? "").not.toBe("A text");
  await type("A text!");
  await wait();
  expect(saveDayNote).not.toHaveBeenCalledWith(B, "A text!");
  await act(async () => b.resolve({ text: "B text" }));
  expect(field().value).toBe("B text");
});

it("ignores a late response for the previous day", async () => {
  const a = deferred();
  fetchDayNote.mockImplementation((day) => (day === A ? a.promise : Promise.resolve({ text: "B text" })));
  await render(A);
  await render(B);
  await act(async () => a.resolve({ text: "A text" }));
  expect(field().value).toBe("B text");
});

it("does not let a keystroke replace a note that failed to load", async () => {
  fetchDayNote.mockRejectedValue(new Error("502"));
  await render(A);
  await type("x");
  await wait();
  expect(saveDayNote).not.toHaveBeenCalled();
});

it("shows that saving failed", async () => {
  saveDayNote.mockRejectedValue(new Error("502"));
  await render(A);
  await type("typed on A");
  await wait();
  expect(container.textContent).toMatch(/не удалось сохранить|не сохран/i);
});

it("retries a failed save from the message", async () => {
  saveDayNote.mockRejectedValueOnce(new Error("502"));
  await render(A);
  await type("typed on A");
  await wait();
  expect(field().value).toBe("typed on A");
  await act(async () => container.querySelector('[role="alert"] button').click());
  expect(saveDayNote).toHaveBeenLastCalledWith(A, "typed on A");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("retries a failed load from the message", async () => {
  fetchDayNote.mockRejectedValueOnce(new Error("502"));
  await render(A);
  expect(field().disabled).toBe(true);
  await act(async () => container.querySelector('[role="alert"] button').click());
  expect(field().disabled).toBe(false);
  expect(field().value).toBe(`note ${A}`);
});

it("shows the typed text when returning to a day whose save is still in flight", async () => {
  const save = deferred();
  saveDayNote.mockReturnValue(save.promise);
  let stored = "old";
  fetchDayNote.mockImplementation(async () => ({ text: stored }));
  await render(A);
  await type("typed on A");
  await render(B);
  await render(A);
  expect(field().value).not.toBe("old");
  stored = "typed on A";
  await act(async () => save.resolve({ ok: true }));
  expect(field().value).toBe("typed on A");
});

it("keeps the text of a day that was left before its save failed", async () => {
  saveDayNote.mockRejectedValueOnce(new Error("502"));
  await render(A);
  await type("typed on A");
  await render(B);
  await render(A);
  expect(field().value).toBe("typed on A");
  expect(container.textContent).toMatch(/не удалось сохранить/i);
  await act(async () => container.querySelector('[role="alert"] button').click());
  expect(saveDayNote).toHaveBeenCalledTimes(2);
});

it("sends saves of one day in order", async () => {
  const first = deferred();
  saveDayNote.mockReturnValueOnce(first.promise);
  await render(A);
  await type("one");
  await wait();
  await type("two");
  await wait();
  expect(saveDayNote).toHaveBeenCalledTimes(1);
  await act(async () => first.resolve({ ok: true }));
  expect(saveDayNote).toHaveBeenLastCalledWith(A, "two");
});
