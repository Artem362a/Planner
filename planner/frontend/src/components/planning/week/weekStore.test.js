import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import createWeekStore, { onChangesSaved } from "./weekStore";

const WEEK = "2026-10-05";
const task = (id, day = "2026-10-06", rest = {}) => ({
  id, task_type: "normal", status: 0, start_date: day, end_date: day, order_index: id, ...rest,
});

let store;
let requests;

beforeEach(() => {
  store = createWeekStore(WEEK);
  requests = [];
  store.load([task(1), task(2)], store.startLoad());
});

// Незаконченная очередь спрашивала бы о закрытии вкладки и в следующих тестах.
afterEach(async () => {
  for (let i = 0; i < requests.length; i += 1) {
    requests[i].reject(new Error("тест закончен"));
    await flush();
  }
});

const flush = () => new Promise((resolve) => setTimeout(resolve));
const days = () => Object.fromEntries(store.getTasks().map((t) => [t.id, t.start_date.slice(-2)]));

function move(taskId, day, week = WEEK) {
  const change = (t) => (t.id === taskId ? { ...t, start_date: day, end_date: day } : t);
  const done = store.push({
    taskId, task: store.find(taskId), week,
    apply: (tasks) => tasks.map(change),
    settle: (tasks, saved) => tasks.map((t) => (t.id === taskId ? saved : t)),
    send: (current) => new Promise((resolve, reject) => requests.push({ current, day, resolve, reject })),
  });
  done.catch(() => {});
  return done;
}
const answer = async (index) => {
  const { current, day, resolve } = requests[index];
  resolve({ ...current, start_date: day, end_date: day });
  await flush();
};

it("shows changes at once and sends them one by one from the saved state", async () => {
  move(1, "2026-10-07");
  move(1, "2026-10-08");
  move(2, "2026-10-09");
  expect(days()).toEqual({ 1: "08", 2: "09" });
  expect(requests).toHaveLength(1);
  await answer(0);
  expect(days()).toEqual({ 1: "08", 2: "09" });
  expect(requests).toHaveLength(2);
  expect(requests[1].current.start_date).toBe("2026-10-07");
});

it("tells once that the queue is empty", async () => {
  const idle = vi.fn();
  const stop = onChangesSaved(idle);
  move(1, "2026-10-07");
  move(2, "2026-10-08");
  await answer(0);
  expect(idle).not.toHaveBeenCalled();
  await answer(1);
  expect(idle).toHaveBeenCalledTimes(1);
  stop();
});

describe("a reload that was asked before a change was saved", () => {
  it("does not bring the old dates back", async () => {
    const startedAt = store.startLoad();
    move(1, "2026-10-07");
    move(2, "2026-10-08");
    await answer(0);
    store.load([task(1), task(2)], startedAt);
    expect(days()).toEqual({ 1: "07", 2: "08" });
    await answer(1);
    expect(days()).toEqual({ 1: "07", 2: "08" });
    // Запрошена после сохранения — ей верим целиком.
    store.load([task(1, "2026-10-10"), task(2)], store.startLoad());
    expect(days()).toEqual({ 1: "10", 2: "06" });
  });
});

it("drops the waiting changes of a task whose change failed, but not of the others", async () => {
  await answerAfter(move(1, "2026-10-07"));
  const failed = move(1, "2026-10-08");
  const waiting = move(1, "2026-10-09");
  const other = move(2, "2026-10-10");
  requests[1].reject(new Error("нельзя"));
  await expect(failed).rejects.toThrow("нельзя");
  await expect(waiting).rejects.toThrow("нельзя");
  await flush();
  expect(days()).toEqual({ 1: "07", 2: "10" });
  expect(requests).toHaveLength(3);
  await answer(2);
  await other;
});

async function answerAfter(done) {
  await answer(0);
  await done;
}

it("takes a task that left the week off the list and returns it on a failure", async () => {
  move(1, "2026-10-12");
  expect(days()).toEqual({ 2: "06" });
  requests[0].reject(new Error("нельзя"));
  await flush();
  expect(days()).toEqual({ 1: "06", 2: "06" });
});

it("keeps sending after the week was left, without touching a template on screen", async () => {
  move(1, "2026-10-07");
  move(2, "2026-10-08");
  store.show(null, [task(-1)]);
  await answer(0);
  await answer(1);
  expect(requests).toHaveLength(2);
  expect(store.getTasks()).toEqual([task(-1)]);
});

it("does not apply an answer counted for another week", async () => {
  const long = task(3, "2026-10-08", { end_date: "2026-10-14" });
  store.load([long], store.startLoad());
  store.push({
    taskId: 3, task: long, week: WEEK,
    apply: (tasks) => tasks.map((t) => ({ ...t, status: 1 })),
    settle: () => [{ ...long, status: 1, day_volume: { "2026-10-08": 5 } }],
    send: async () => ({}),
  });
  store.show("2026-10-12");
  store.load([long], 0);
  await flush();
  expect(store.getTasks()).toEqual([{ ...long, status: 1 }]);
});

it("asks before closing the tab while any of two queues is busy", async () => {
  vi.stubGlobal("localStorage", { getItem: () => "token" });
  const isAsked = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  move(1, "2026-10-07");
  store = createWeekStore(WEEK); // страницу закрыли и открыли снова
  store.load([task(1)], store.startLoad());
  move(1, "2026-10-08");
  await answer(1);
  expect(isAsked()).toBe(true);
  await answer(0);
  expect(isAsked()).toBe(false);
  vi.unstubAllGlobals();
});
