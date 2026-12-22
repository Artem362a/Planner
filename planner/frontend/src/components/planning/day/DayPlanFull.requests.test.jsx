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

it("does not replace a day start saved while the settings were still loading", async () => {
  const settings = deferred();
  let stored = null;
  api.fetchDaySettings.mockImplementation((day) =>
    day === DAY && !stored ? settings.promise : Promise.resolve({ start_time: stored }));
  api.saveDaySettings.mockImplementation(async (_day, value) => { stored = value; });
  await render();
  const input = container.querySelector('.day-start-bar input[type="time"]');
  await type(input, "08:00");
  await act(async () => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(api.saveDaySettings).toHaveBeenCalledWith(DAY, "08:00");
  await act(async () => settings.resolve({ start_time: "06:00" }));
  expect(input.value).toBe("08:00");
});

it("refreshes the shown day while tasks of the previous one are still being deleted", async () => {
  api.fetchDayTasks.mockImplementation(async (day) => (day === DAY ? [task(1, "Задача А")] : []));
  api.deleteDayTask.mockReturnValue(new Promise(() => {}));
  await openList();
  const fire = (selector, name) =>
    act(async () => container.querySelector(selector).dispatchEvent(new Event(name, { bubbles: true, cancelable: true })));
  await fire(".day-task-drag-handle", "dragstart");
  await fire(".day-task-trash", "drop");
  expect(api.deleteDayTask).toHaveBeenCalledTimes(1);
  await render(NEXT);
  api.fetchDayTasks.mockResolvedValue([task(3, "Новая")]);
  await tasksChanged();
  expect(container.textContent).toContain("Новая");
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

// Server double for creating a task: keeps rows, so a duplicate would be visible.
function serveTasks(...rows) {
  const server = { rows };
  api.fetchDayTasks.mockImplementation(async (day) => (day === DAY ? server.rows.map((row) => ({ ...row })) : []));
  api.createDayTask.mockImplementation(async (_day, body) => {
    const created = { ...body, id: 100 + server.rows.length };
    server.rows = [...server.rows, created];
    return { ...created };
  });
  api.updateDayTask.mockImplementation(async (_day, id, body) => {
    server.rows = server.rows.map((row) => (row.id === id ? { ...row, ...body, id } : row));
    return { ...server.rows.find((row) => row.id === id) };
  });
  api.reorderDayTasks.mockResolvedValue({ ok: true });
  return server;
}

it("retries only the reorder after a task was created", async () => {
  const server = serveTasks(task(1, "Обед", { start_time: "12:00" }));
  api.reorderDayTasks.mockRejectedValueOnce(new Error("502"));
  await render();
  await openCreateForm();
  await type(field("title"), "Созвон");
  await click(button("Начало–Конец"));
  await type(field("start_time"), "10:00");
  await type(field("end_time"), "11:00");
  await submit();
  expect(container.querySelector(".form-error-banner").textContent).toContain("Задача создана");
  await submit();
  expect(server.rows.filter((row) => row.title === "Созвон")).toHaveLength(1);
  expect(api.reorderDayTasks).toHaveBeenCalledTimes(2);
  expect(api.reorderDayTasks).toHaveBeenLastCalledWith(DAY, [101, 1]);
  expect(field("title")).toBeNull();
});

it("retries the confirmed shift of a fixed task after a task was created", async () => {
  const server = serveTasks(task(1, "Обед", { start_time: "06:00" }));
  await openList();
  const card = container.querySelector(".day-task-item");
  card.getBoundingClientRect = () => ({ top: 0, height: 100 });
  await act(async () => card.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientY: 5 })));
  await click(container.querySelector(".day-hover-insert--top"));
  await type(field("title"), "Зарядка");
  const [hours, minutes] = container.querySelectorAll(".task-duration-field input");
  await type(hours, "01");
  await type(minutes, "00");
  await submit();
  const update = api.updateDayTask.getMockImplementation();
  api.updateDayTask.mockRejectedValueOnce(new Error("502"));
  await click(button("Добавить (сдвинет задачу)"));
  expect(server.rows[0].start_time).toBe("06:00");
  api.updateDayTask.mockImplementation(update);
  await submit();
  expect(api.createDayTask).toHaveBeenCalledTimes(1);
  expect(server.rows[0].start_time).toBe("07:00");
  expect(field("title")).toBeNull();
});

const SUBTASKS = ["A", "B", "C"].map((title, index) => ({ id: 11 + index, title, done: false }));
const subtaskBoxes = () => [...container.querySelectorAll('.subtask-item input[type="checkbox"]')];
const doneFlags = (row) => row.subtasks.map((subtask) => subtask.done);

// Holds every PATCH until the test lets the next one through.
function gateUpdates() {
  const update = api.updateDayTask.getMockImplementation();
  const gates = [];
  api.updateDayTask.mockImplementation(async (...args) => {
    const gate = deferred();
    gates.push(gate);
    await gate.promise;
    return update(...args);
  });
  return {
    next: () => act(async () => gates.shift().resolve()),
    fail: () => act(async () => gates.shift().reject(new Error("502"))),
  };
}

it("keeps both quick subtask ticks, also when the day is refetched in between", async () => {
  const server = serveTasks(task(1, "Работа", { subtasks: SUBTASKS }));
  const updates = gateUpdates();
  await openList();
  await click(container.querySelector(".subtasks-count-btn"));
  await click(subtaskBoxes()[0]);
  await click(subtaskBoxes()[1]);
  expect(api.updateDayTask).toHaveBeenCalledTimes(1);
  await tasksChanged();
  expect(subtaskBoxes().map((box) => box.checked)).toEqual([true, true, false]);
  await updates.next();
  await updates.next();
  expect(doneFlags(server.rows[0])).toEqual([true, true, false]);
  expect(subtaskBoxes().map((box) => box.checked)).toEqual([true, true, false]);
});

it("undoes only the failed subtask tick and reports it", async () => {
  const server = serveTasks(task(1, "Работа", { subtasks: SUBTASKS }));
  const updates = gateUpdates();
  await render();
  await click(container.querySelector(".day-timeline-subtask-badge"));
  await click(subtaskBoxes()[0]);
  await click(subtaskBoxes()[1]);
  await updates.fail();
  await updates.next();
  expect(doneFlags(server.rows[0])).toEqual([false, true, false]);
  expect(subtaskBoxes().map((box) => box.checked)).toEqual([false, true, false]);
  expect(container.querySelector('.task-modal--subtasks [role="alert"]').textContent).toContain("Не удалось сохранить");
});

it("completing a task does not undo a subtask change still being saved", async () => {
  const server = serveTasks(task(1, "Работа", { subtasks: SUBTASKS }));
  const updates = gateUpdates();
  await openList();
  await click(container.querySelector(".subtasks-count-btn"));
  await click(container.querySelector(".subtask-remove-btn"));
  await click(container.querySelector('[aria-label="Выполнить задачу: Работа"]'));
  await updates.next();
  await updates.next();
  expect(server.rows[0].subtasks.map((subtask) => subtask.title)).toEqual(["B", "C"]);
  expect(server.rows[0].status).toBe(1);
});

it("ticks subtasks of a template locally", async () => {
  api.fetchDayTemplates.mockResolvedValue([
    { id: 5, name: "Шаблон", color: "#9B7BE8", tasks: [{ title: "Из шаблона", duration_min: 30, subtasks: SUBTASKS }] },
  ]);
  await render();
  await click(button("Применить шаблон"));
  await click(container.querySelector(".template-edit-btn"));
  await click(container.querySelector(".subtasks-count-btn"));
  await click(subtaskBoxes()[0]);
  await click(subtaskBoxes()[1]);
  expect(subtaskBoxes().map((box) => box.checked)).toEqual([true, true, false]);
  expect(api.updateDayTask).not.toHaveBeenCalled();
});

const volumeTask = (done) =>
  task(1, "Читать", { volume: { unit: "стр.", target: 100, done_today: done, done_total: done } });
const setVolume = async (value) => {
  const input = () => container.querySelector(".volume-log input");
  await act(async () => input().focus());
  await type(input(), value);
  await act(async () => input().blur());
};

it("shows a volume saved while the editor was open and saves the old value again", async () => {
  let row = volumeTask(20);
  const saving = deferred();
  api.fetchDayTasks.mockImplementation(async () => [row]);
  api.logDayTaskVolume.mockImplementation(async (_day, _id, done) => {
    await saving.promise;
    row = volumeTask(done);
    return row;
  });
  await openList();
  await setVolume("35");
  await click(container.querySelector(".day-task-edit"));
  await act(async () => saving.resolve());
  expect(container.querySelector(".volume-badge-text").textContent).toBe("35 / 100 стр.");
  await click(button("Отмена"));
  await setVolume("20");
  expect(api.logDayTaskVolume).toHaveBeenCalledTimes(2);
});

it("catches up on a change announced while the editor was open", async () => {
  api.fetchDayTasks.mockResolvedValue([task(1, "Работа")]);
  await openList();
  await click(container.querySelector(".day-task-edit"));
  api.fetchDayTasks.mockClear().mockResolvedValue([task(1, "Работа"), task(2, "Из бота")]);
  await tasksChanged();
  expect(api.fetchDayTasks).not.toHaveBeenCalled();
  await click(button("Отмена"));
  expect(api.fetchDayTasks).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("Из бота");
});

const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? "";

it("does not leave the previous day's tasks when a day fails to load, and retries", async () => {
  api.fetchDayTasks.mockImplementation(async (day) => {
    if (day === DAY) return [task(1, "Задача А")];
    throw new Error("502");
  });
  await openList();
  await render(NEXT);
  expect(container.textContent).not.toContain("Задача А");
  expect(container.textContent).not.toContain("Пока нет задач");
  expect(alertText()).toContain("Не удалось загрузить задачи");
  api.fetchDayTasks.mockResolvedValue([task(2, "Задача Б")]);
  await click(button("Повторить"));
  expect(container.textContent).toContain("Задача Б");
  expect(alertText()).toBe("");
});

it("keeps loaded tasks when a background refetch fails", async () => {
  api.fetchDayTasks.mockResolvedValue([task(1, "Работа")]);
  await openList();
  api.fetchDayTasks.mockRejectedValue(new Error("502"));
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  expect(container.textContent).toContain("Работа");
  expect(alertText()).toContain("Не удалось загрузить задачи");
});

it("shows errors below the selection toolbar of the list, not under it", async () => {
  api.fetchDayTasks.mockResolvedValue([task(1, "Работа"), task(2, "Обед")]);
  api.reorderDayTasks.mockRejectedValue(new Error("502"));
  await openList();
  const fire = (selector, name) =>
    act(async () => container.querySelector(selector).dispatchEvent(new Event(name, { bubbles: true, cancelable: true })));
  await fire(".day-task-item", "contextmenu");
  await fire(".day-task-drag-handle", "dragstart");
  await fire(".day-task-drag-handle", "dragend");
  api.fetchDayTasks.mockRejectedValue(new Error("502"));
  await tasksChanged();
  const toolbar = container.querySelector(".day-list-selection-actions");
  const alerts = [...container.querySelectorAll('[role="alert"]')];
  expect(alerts.map((alert) => alert.querySelector("span").textContent)).toEqual([
    "Не удалось сохранить новый порядок задач.", "Не удалось загрузить задачи этого дня.",
  ]);
  for (const alert of alerts) {
    // The toolbar is absolutely positioned above its pane.
    expect(toolbar.parentElement.contains(alert)).toBe(true);
    expect(toolbar.compareDocumentPosition(alert)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  }
});

it.each(["Таймлайн", "Список"])("does not call a day empty while it is loading: %s", async (view) => {
  const loading = deferred();
  api.fetchDayTasks.mockReturnValue(loading.promise);
  await render();
  await click(button(view));
  expect(container.textContent).not.toContain("Пока нет задач");
  await act(async () => loading.resolve([]));
  expect(container.textContent).toContain("Пока нет задач");
});

it.each([
  ["completing", "updateDayTask", '[aria-label="Выполнить задачу: Работа"]'],
  ["deleting", "deleteDayTask", ".day-task-delete"],
])("reports a failure of %s a task", async (_name, request, selector) => {
  api.fetchDayTasks.mockResolvedValue([task(1, "Работа")]);
  api[request].mockRejectedValue(new Error("Failed to fetch"));
  await openList();
  await click(container.querySelector(selector));
  expect(alertText()).toContain("Не удалось");
  expect(container.textContent).toContain("Работа");
  expect(container.querySelector('[aria-label="Выполнить задачу: Работа"]').checked).toBe(false);
});

it("shows the reason given by the server", async () => {
  api.fetchDayTasks.mockResolvedValue([task(1, "Работа")]);
  api.updateDayTask.mockRejectedValue(new Error("План не может продолжаться более 48 часов"));
  await openList();
  await click(container.querySelector('[aria-label="Выполнить задачу: Работа"]'));
  expect(alertText()).toContain("более 48 часов");
});

it("gives the typed subtask back when adding it fails", async () => {
  api.fetchDayTasks.mockResolvedValue([task(1, "Работа", { subtasks: SUBTASKS })]);
  api.updateDayTask.mockRejectedValue(new Error("Failed to fetch"));
  await openList();
  await click(container.querySelector(".subtasks-count-btn"));
  const input = () => container.querySelector(".subtask-inline-add-row input");
  await type(input(), "Важный текст");
  await click(container.querySelector(".subtask-inline-add-row button"));
  expect(input().value).toBe("Важный текст");
  expect(alertText()).toContain("Не удалось");
});

it("shows a readable message in the task form when the server is unreachable", async () => {
  api.createDayTask.mockRejectedValue(new TypeError("Failed to fetch"));
  await render();
  await openCreateForm();
  await type(field("title"), "Новая");
  await submit();
  expect(container.querySelector(".form-error-banner").textContent).toBe("Не удалось сохранить задачу.");
});

it("reports failures of template actions where they happen", async () => {
  const down = new Error("Failed to fetch");
  vi.stubGlobal("confirm", () => true);
  await render();
  api.createDayTemplate.mockRejectedValue(down);
  await click(button("Сохранить как шаблон"));
  await type(container.querySelector(".save-template-input"), "Шаблон");
  await click(container.querySelector(".save-template-modal .primary-btn"));
  expect(container.querySelector(".save-template-modal .form-error-banner").textContent).toContain("Не удалось");
  await click(button("Отмена"));

  api.fetchDayTemplates.mockRejectedValueOnce(down);
  await click(button("Применить шаблон"));
  expect(alertText()).toContain("Не удалось загрузить шаблоны");

  api.fetchDayTemplates.mockResolvedValue([{ id: 5, name: "Шаблон", color: "#9B7BE8", tasks: [] }]);
  api.deleteDayTemplate.mockRejectedValue(down);
  await click(button("Применить шаблон"));
  await click(container.querySelector(".template-delete-btn"));
  expect(container.querySelector(".apply-template-modal .form-error-banner").textContent).toContain("Не удалось");
  expect(container.querySelector(".template-name").textContent).toBe("Шаблон");

  api.updateDayTemplate.mockRejectedValue(down);
  await click(container.querySelector(".template-edit-btn"));
  await click(button("Сохранить шаблон"));
  expect(alertText()).toContain("Не удалось сохранить шаблон");
  expect(button("Сохранить шаблон")).toBeTruthy();
});

it("reports failures of the import from the week", async () => {
  const openImport = () =>
    act(async () => { window.dispatchEvent(new CustomEvent("open-day-import-week")); });
  await render();
  api.fetchWeekImportCandidates.mockRejectedValueOnce(new Error("Failed to fetch"));
  await openImport();
  expect(alertText()).toContain("Не удалось загрузить задачи недели");
  api.fetchWeekImportCandidates.mockResolvedValue([{ week_task_id: 3, import_day: DAY, title: "Отчёт" }]);
  api.importWeekTasksToDay.mockRejectedValue(new Error("Failed to fetch"));
  await openImport();
  await click(container.querySelector(".week-import-item input"));
  await click(button("Импортировать"));
  expect(container.querySelector(".week-import-modal .form-error-banner").textContent).toContain("Не удалось");
});

it("creates one template on a double click", async () => {
  api.createDayTemplate.mockReturnValue(deferred().promise);
  await render();
  await click(button("Сохранить как шаблон"));
  await type(container.querySelector(".save-template-input"), "Шаблон");
  const save = container.querySelector(".save-template-modal .primary-btn");
  await click(save);
  await click(save);
  expect(api.createDayTemplate).toHaveBeenCalledTimes(1);
  expect(save.disabled).toBe(true);
});

it("saves an edited template once on a double click and allows a retry after a failure", async () => {
  const saving = deferred();
  api.fetchDayTemplates.mockResolvedValue([{ id: 5, name: "Шаблон", color: "#9B7BE8", tasks: [] }]);
  api.updateDayTemplate.mockReturnValue(saving.promise);
  await render();
  await click(button("Применить шаблон"));
  await click(container.querySelector(".template-edit-btn"));
  await click(button("Сохранить шаблон"));
  await click(button("Сохранить шаблон"));
  expect(api.updateDayTemplate).toHaveBeenCalledTimes(1);
  await act(async () => saving.reject(new Error("502")));
  expect(button("Сохранить шаблон").disabled).toBe(false);
});

it("imports tasks from the week once on a double click", async () => {
  api.fetchWeekImportCandidates.mockResolvedValue([{ week_task_id: 3, import_day: DAY, title: "Отчёт" }]);
  api.importWeekTasksToDay.mockReturnValue(deferred().promise);
  await render();
  await act(async () => { window.dispatchEvent(new CustomEvent("open-day-import-week")); });
  await click(container.querySelector(".week-import-item input"));
  await click(button("Импортировать"));
  await click(button("Импортировать"));
  expect(api.importWeekTasksToDay).toHaveBeenCalledTimes(1);
});

const smallTasks = [1, 2, 3].map((id) => task(id, `Мелочь ${id}`, { duration_min: 5 }));

it("takes the collapsed small-task group out of the tab order and names its controls", async () => {
  api.fetchDayTasks.mockResolvedValue(smallTasks);
  await render();
  const toggle = container.querySelector(".day-timeline-group-toggle");
  const list = container.querySelector(".day-timeline-group-list");
  expect(list.hasAttribute("inert")).toBe(true);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(list.querySelector('[aria-label="Выполнить задачу: Мелочь 1"]')).not.toBeNull();
  await click(toggle);
  expect(list.hasAttribute("inert")).toBe(false);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
});

it("announces the state of a small-task group attached to a bigger task", async () => {
  api.fetchDayTasks.mockResolvedValue([...smallTasks.slice(0, 2), task(4, "Работа")]);
  await render();
  const toggle = container.querySelector(".day-timeline-attached-task--button");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelector('[aria-label="Выполнить задачу: Мелочь 2"]')).not.toBeNull();
});

it("shows imported tasks and does not log their contents", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  api.fetchWeekImportCandidates.mockResolvedValue([{ week_task_id: 3, import_day: DAY, title: "Отчёт" }]);
  api.importWeekTasksToDay.mockResolvedValue([task(7, "Отчёт")]);
  await openList();
  await act(async () => { window.dispatchEvent(new CustomEvent("open-day-import-week")); });
  await click(container.querySelector(".week-import-item input"));
  api.fetchDayTasks.mockResolvedValue([task(7, "Отчёт")]);
  await click(button("Импортировать"));
  expect(container.querySelector(".week-import-modal")).toBeNull();
  expect(container.querySelector(".day-task-title").textContent).toBe("Отчёт");
  expect(log).not.toHaveBeenCalled();
});

it("opens its modals as named dialogs that hold the focus", async () => {
  api.fetchDayTasks.mockResolvedValue([task(1, "Отчёт", { duration_min: 60 })]);
  await openList(DAY);
  const opener = container.querySelector(".day-task-edit");
  opener.focus();
  await click(opener);
  const form = container.querySelector('[role="dialog"]');
  expect(document.getElementById(form.getAttribute("aria-labelledby")).textContent).toBe("Редактировать задачу");
  expect(form.contains(document.activeElement)).toBe(true);

  await click(form.querySelector(".category-picker-trigger"));
  await click(document.querySelector(".category-picker-manage"));
  const manager = document.activeElement.closest('[role="dialog"]');
  expect(document.getElementById(manager.getAttribute("aria-labelledby")).textContent).toBe("Управление категориями");
  await click([...manager.querySelectorAll("button")].find((element) => element.textContent.trim() === "Закрыть"));
  expect(document.activeElement).toBe(form.querySelector(".category-picker-trigger"));

  await click(button("Отмена"));
  expect(document.activeElement).toBe(opener);
});

it("names the icon buttons of the list and of the forms after their item", async () => {
  api.fetchDayTasks.mockResolvedValue([task(1, "Работа", { subtasks: [{ id: 5, title: "Письмо", done: false }] })]);
  const name = (selector) => container.querySelector(selector).getAttribute("aria-label");
  await openList(DAY);
  expect(name(".day-task-delete")).toBe("Удалить задачу Работа");
  expect(name(".day-task-edit")).toBe("Редактировать задачу Работа");

  const toggle = container.querySelector(".subtasks-count-btn");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(name(".subtask-remove-btn")).toBe("Удалить подзадачу Письмо");
  expect(name(".subtask-inline-add-row button")).toBe("Добавить подзадачу");

  await click(container.querySelector(".day-task-edit"));
  expect(name(".subtasks-form-remove")).toBe("Удалить подзадачу Письмо");
  expect(name(".subtasks-form-input-row button")).toBe("Добавить подзадачу");
});
