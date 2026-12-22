import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DayPlanFull from "./DayPlanFull";
import * as api from "../../../api/tasks";

vi.mock("../../../api/tasks", async (importOriginal) =>
  Object.fromEntries(Object.keys(await importOriginal()).map((name) => [name, vi.fn()]))
);
vi.mock("../../goals/DayGoalsPanel", () => ({ default: () => null }));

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
const render = (day = DAY) =>
  act(async () => root.render(<DayPlanFull selectedDate={new Date(`${day}T00:00:00`)} />));
const button = (name) =>
  [...container.querySelectorAll("button")].find((element) => element.textContent.trim() === name);
const click = async (element) => {
  expect(element).toBeTruthy();
  await act(async () => element.click());
};
const type = (input, value) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const field = (name) => container.querySelector(`.task-modal-form input[name="${name}"]`);
const submit = () => act(async () => field("title").form.requestSubmit());
const tasksChanged = () =>
  act(async () => { window.dispatchEvent(new CustomEvent("day-tasks-changed")); });
const openList = async (day) => {
  await render(day);
  await click(button("Список"));
};
const openCreateForm = () =>
  act(async () => { window.dispatchEvent(new CustomEvent("open-day-create-task")); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.values(api).forEach((mock) => mock.mockReset());
  api.fetchDayTasks.mockResolvedValue([]);
  api.fetchDaySettings.mockResolvedValue({ start_time: "06:00" });
  api.fetchDayNote.mockResolvedValue({ text: "" });
  api.fetchCategories.mockResolvedValue([]);
  api.fetchDayTemplates.mockResolvedValue([]);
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

it("ignores tasks and settings of the previous day arriving last", async () => {
  const tasks = { [DAY]: deferred(), [NEXT]: deferred() };
  const settings = { [DAY]: deferred(), [NEXT]: deferred() };
  api.fetchDayTasks.mockImplementation((day) => tasks[day]?.promise ?? Promise.resolve([]));
  api.fetchDaySettings.mockImplementation((day) => settings[day]?.promise ?? Promise.resolve(null));
  await openList(DAY);
  await render(NEXT);
  await act(async () => { tasks[NEXT].resolve([task(2, "Задача Б")]); settings[NEXT].resolve({ start_time: "09:00" }); });
  await act(async () => { tasks[DAY].resolve([task(1, "Задача А")]); settings[DAY].resolve({ start_time: "07:00" }); });
  expect(container.textContent).toContain("Задача Б");
  expect(container.textContent).not.toContain("Задача А");
  expect(container.querySelector('.day-start-bar input[type="time"]').value).toBe("09:00");
});

it("keeps the newest of two refetches of one day", async () => {
  await openList();
  const older = deferred();
  api.fetchDayTasks.mockReturnValueOnce(older.promise).mockResolvedValue([task(1, "Свежая")]);
  await tasksChanged();
  await tasksChanged();
  await act(async () => older.resolve([task(1, "Старая")]));
  expect(container.textContent).toContain("Свежая");
  expect(container.textContent).not.toContain("Старая");
});

it("does not leak a refetch of the real day into the template being edited", async () => {
  api.fetchDayTemplates.mockResolvedValue([
    { id: 5, name: "Шаблон", color: "#9B7BE8", tasks: [{ title: "Из шаблона", duration_min: 30 }] },
  ]);
  api.updateDayTemplate.mockImplementation(async (id, body) => ({ id, ...body }));
  await render();
  const refetch = deferred();
  api.fetchDayTasks.mockReturnValueOnce(refetch.promise);
  await tasksChanged();
  await click(button("Применить шаблон"));
  await click(container.querySelector(".template-edit-btn"));
  await act(async () => refetch.resolve([task(9, "Реальная")]));
  await click(button("Сохранить шаблон"));
  expect(api.updateDayTemplate.mock.calls[0][1].tasks.map((item) => item.title)).toEqual(["Из шаблона"]);
});

it("does not put the list of the previous day into the new one when a save ends after the switch", async () => {
  api.fetchDayTasks.mockImplementation(async (day) => (day === DAY ? [task(1, "Задача А")] : []));
  const created = deferred();
  api.createDayTask.mockReturnValue(created.promise);
  await openList();
  await openCreateForm();
  await type(field("title"), "Новая");
  await submit();
  await render(NEXT);
  await act(async () => created.resolve(task(3, "Новая")));
  expect(container.textContent).not.toContain("Задача А");
  expect(container.textContent).not.toContain("Новая");
});

it.each([0, 1])("editing a task keeps its status %s", async (status) => {
  api.fetchDayTasks.mockResolvedValue([task(1, "Опечтка", { status })]);
  api.updateDayTask.mockImplementation(async (_day, id, body) => ({ ...body, id }));
  await openList();
  await click(container.querySelector(".day-task-edit"));
  await type(field("title"), "Опечатка");
  await submit();
  expect(api.updateDayTask).toHaveBeenCalledTimes(1);
  expect(api.updateDayTask.mock.calls[0][2]).toMatchObject({ title: "Опечатка", status });
});
