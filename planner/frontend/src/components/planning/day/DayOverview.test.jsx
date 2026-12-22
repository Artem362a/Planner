import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DayOverview from "./DayOverview";
import * as api from "../../../api/tasks";

vi.mock("../../../api/tasks", () => ({
  fetchDayTasks: vi.fn(),
  fetchCategories: vi.fn(),
  fetchDaySettings: vi.fn(),
  updateDayTask: vi.fn(),
}));

const DAY = "2026-10-09";
const NEXT = "2026-10-10";
let root, container;
const task = (id, title, over) => ({
  id, title, status: 0, duration_min: 60, priority: "medium", subtasks: [], order_index: 0, ...over,
});
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const render = (day = DAY) => act(async () => root.render(<DayOverview selectedDay={day} />));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.values(api).forEach((mock) => mock.mockReset());
  api.fetchDayTasks.mockResolvedValue([task(1, "Работа")]);
  api.fetchCategories.mockResolvedValue([]);
  api.fetchDaySettings.mockResolvedValue({ start_time: "06:00" });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("ignores the day start of the previous day arriving last", async () => {
  const settings = { [DAY]: deferred(), [NEXT]: deferred() };
  api.fetchDaySettings.mockImplementation((day) => settings[day].promise);
  await render(DAY);
  await render(NEXT);
  await act(async () => settings[NEXT].resolve({ start_time: "09:00" }));
  await act(async () => settings[DAY].resolve({ start_time: "07:00" }));
  expect(container.querySelector(".day-overview-timeline-meta-time").textContent).toContain("09:00");
});
