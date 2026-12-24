import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DayPlanFull from "./DayPlanFull";
import * as api from "../../../api/tasks";

vi.mock("../../../api/tasks", async (importOriginal) =>
  Object.fromEntries(Object.keys(await importOriginal()).map((name) => [name, vi.fn()]))
);
vi.mock("../../goals/DayGoalsPanel", () => ({ default: () => null }));

const DAY = "2026-10-09";
const NEXT = "2026-10-10";
let root, container, plans;

const task = (id, title, over) => ({
  id, title, status: 0, duration_min: 60, priority: "medium", category: "home", subtasks: [],
  start_time: null, start_day_offset: 0, order_index: id, remind_lead_min: null, ...over,
});
const $ = (selector) => container.querySelector(selector);
const $$ = (selector) => [...container.querySelectorAll(selector)];
const texts = (selector) => $$(selector).map((element) => element.textContent);
const button = (name) => $$("button").find((element) => element.textContent.trim() === name);
const click = async (element) => {
  expect(element).toBeTruthy();
  await act(async () => element.click());
};
const type = (input, value) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const render = (day = DAY, props) =>
  act(async () => root.render(<DayPlanFull selectedDate={new Date(`${day}T00:00:00`)} {...props} />));
const openList = async (tasks, props) => {
  plans[DAY] = tasks;
  await render(DAY, props);
  await click(button("Список"));
};
const field = (name) => $(`.task-modal-form input[name="${name}"]`);
const submit = () => act(async () => field("title").form.requestSubmit());
const formError = () => $(".form-error-banner")?.textContent;
const openCreateForm = () =>
  act(async () => { window.dispatchEvent(new CustomEvent("open-day-create-task")); });
const setDuration = async (hours, minutes) => {
  const inputs = $$(".task-duration-field input");
  await type(inputs[0], hours);
  await type(inputs[1], minutes);
};
const setRange = async (start, end) => {
  await click(button("Начало–Конец"));
  await type(field("start_time"), start);
  await type(field("end_time"), end);
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(`${DAY}T08:00:00`) });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.values(api).forEach((mock) => mock.mockReset());
  plans = { [DAY]: [], [NEXT]: [] };
  api.fetchDayTasks.mockImplementation(async (day) => plans[day] ?? []);
  api.fetchDaySettings.mockResolvedValue({ start_time: "06:00" });
  api.fetchDayNote.mockResolvedValue({ text: "" });
  api.fetchCategories.mockResolvedValue([
    { id: 1, key: "home", title: "Дом", color: "#112233", icon: "home" },
    { id: 2, key: "work", title: "Работа", color: "#445566", icon: "" },
  ]);
  api.createDayTask.mockImplementation(async (_day, body) => ({ ...task(100, ""), ...body }));
  api.updateDayTask.mockImplementation(async (_day, id, body) => ({ ...body, id }));
  api.reorderDayTasks.mockResolvedValue({ ok: true });
  api.deleteDayTask.mockResolvedValue({ ok: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete document.elementFromPoint;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("timeline", () => {
  const boxes = () => $$(".day-timeline-task").map((element) => [
    element.querySelector(".day-timeline-title").textContent,
    element.style.top,
    element.style.height,
  ]);

  it("places tasks after each other and gives short ones a minimal height", async () => {
    plans[DAY] = [task(1, "Час"), task(2, "Полчаса", { duration_min: 30 }), task(3, "Два часа", { duration_min: 120 })];
    await render();
    const heights = boxes().map(([title, top, height]) => [title, parseFloat(top), parseFloat(height)]);
    expect(heights).toEqual([["Час", 0, 88], ["Полчаса", 88, 48], ["Два часа", 136, 176]].map(
      ([title, top, height]) => [title, expect.closeTo(top, 5), expect.closeTo(height, 5)]
    ));
    expect(texts(".day-timeline-time")).toEqual(["06:00 – 07:00", "07:00 – 07:30", "07:30 – 09:30"]);
    expect(texts(".day-timeline-hour-label")[0]).toBe("06:00");
    expect(texts(".day-timeline-hour-label").at(-1)).toBe("23:00");
    expect($$(".day-timeline-task")[1].classList.contains("day-timeline-task--compact")).toBe(true);
  });

  it("attaches one or two small tasks to a neighbour and groups three", async () => {
    const small = (id, over) => task(id, `Мелочь ${id}`, { duration_min: 10, ...over });
    plans[DAY] = [
      small(1), task(2, "Утро"), small(3), small(4),
      small(5, { start_time: "12:00" }), small(6), small(7), task(8, "Вечер", { start_time: "18:00" }), small(9),
    ];
    await render();
    expect($$(".day-timeline-task").map((element) => [
      element.querySelector(".day-timeline-title").textContent,
      element.querySelectorAll(":scope .day-timeline-attached-task").length,
    ])).toEqual([["Утро", 1], ["Небольшие задачи", 5], ["Вечер", 1]]);
    expect($(".day-timeline-task--small-group .day-timeline-time").textContent).toBe("5 задачи · 07:10 – 12:30");
    const group = $(".day-timeline-task--small-group");
    expect(group.style.height).toBe("60px");
    await click($(".day-timeline-group-toggle"));
    expect(group.style.height).toBe(`${60 + 34 + 5 * 30}px`);
  });

  it("attaches a pair of small tasks to the previous task when the next one is far away", async () => {
    const small = (id) => task(id, `Мелочь ${id}`, { duration_min: 10 });
    plans[DAY] = [task(1, "Утро"), small(2), small(3), task(4, "Вечер", { start_time: "18:00" })];
    await render();
    const [morning, evening] = $$(".day-timeline-task");
    expect(morning.querySelector(".day-timeline-attached-task--button").textContent).toBe("Небольшие задачи07:00 – 07:20");
    expect(evening.querySelector(".day-timeline-attached-task--button")).toBeNull();
    expect(parseFloat(morning.style.height)).toBeCloseTo(88 + 48 + 48);
  });

  it("marks midnight, time conflicts and the current time", async () => {
    plans[DAY] = [
      task(1, "Сон", { start_time: "22:00", duration_min: 180 }),
      task(2, "Звонок", { start_time: "23:00", duration_min: 40 }),
    ];
    await render();
    expect(texts(".day-timeline-midnight")).toEqual(["Следующий день — 10 октября"]);
    expect(texts(".day-timeline-time")[0]).toBe("22:00 – 01:00 · +1 день");
    expect($$(".day-timeline-task--conflict")).toHaveLength(1);
    expect($(".day-timeline-now-marker").title).toBe("Сейчас 08:00");
    expect(parseFloat($(".day-timeline-now-marker").style.getPropertyValue("--now-marker-top"))).toBeCloseTo(176);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect($(".day-timeline-now-marker").title).toBe("Сейчас 08:01");
    await render(NEXT);
    expect($(".day-timeline-now-marker")).toBeNull();
  });

  it("completes a task by a click and sets a reminder instead in the reminder mode", async () => {
    plans[DAY] = [task(1, "Утро"), task(2, "Обед", { start_time: "12:00" })];
    await render(DAY, { user: { task_reminder_lead_min: 15 } });
    await click($$(".day-timeline-task")[0]);
    expect(api.updateDayTask.mock.lastCall[2]).toMatchObject({ status: 1 });
    await click($$(".day-timeline-task")[0]);
    expect(api.updateDayTask.mock.lastCall[2]).toMatchObject({ status: 0 });

    await click($(".day-remind-mode-btn"));
    expect($(".day-remind-mode-hint").textContent).toContain("за 15 мин до начала");
    await click($$(".day-timeline-task")[0]);
    expect(api.updateDayTask.mock.lastCall[2]).toMatchObject({
      remind_lead_min: 15, remind_anchor_time: "06:00", remind_anchor_day_offset: 0,
    });
    await click($$(".day-timeline-task")[1]);
    expect(api.updateDayTask.mock.lastCall[2]).toMatchObject({ remind_lead_min: 15 });
    expect(api.updateDayTask.mock.lastCall[2]).not.toHaveProperty("remind_anchor_time");
    expect($$(".remind-picked")).toHaveLength(2);
    await click($$(".day-timeline-task")[1]);
    expect(api.updateDayTask.mock.lastCall[2]).toMatchObject({ remind_lead_min: -1 });
  });
});

describe("task editor", () => {
  it("creates a task with a duration at the end of the plan", async () => {
    await openList([task(1, "Утро")], { user: { task_reminder_lead_min: 5 } });
    await openCreateForm();
    await type(field("title"), "Новая");
    await setDuration("01", "30");
    await click($(".task-remind-toggle"));
    await type($(".subtasks-form-input-row input"), "Шаг");
    await click($(".subtasks-form-input-row button"));
    await submit();
    expect(api.createDayTask.mock.calls).toEqual([[DAY, {
      title: "Новая", start_time: "", start_day_offset: 0, duration_min: 90, priority: "medium", category: "home",
      status: 0, subtasks: [{ id: expect.any(Number), title: "Шаг", done: false }], insert_before_id: null,
      remind_lead_min: 5, remind_anchor_time: "07:00", remind_anchor_day_offset: 0,
    }]]);
    expect(texts(".day-task-title")).toEqual(["Утро", "Новая"]);
    expect(field("title")).toBeNull();
  });

  it("takes the category from the title until one is chosen by hand", async () => {
    await render();
    await openCreateForm();
    const chosen = () => $(".category-picker-trigger").textContent;
    await type(field("title"), "Работа: отчёт");
    expect(chosen()).toContain("Работа");
    await type(field("title"), "Отчёт");
    expect(chosen()).toContain("Дом");
    await type(field("title"), "Работа");
    await click(field("important"));
    await submit();
    expect(api.createDayTask.mock.lastCall[1]).toMatchObject({ category: "work", priority: "high" });
  });

  it("does not change the category of an existing task", async () => {
    await openList([task(1, "Отчёт")]);
    await click($(".day-task-edit"));
    await type(field("title"), "Работа");
    await submit();
    expect(api.updateDayTask.mock.lastCall[2]).toMatchObject({ title: "Работа", category: "home" });
  });

  it("puts a task with a fixed time where it belongs", async () => {
    await openList([task(1, "Утро"), task(2, "Обед", { start_time: "12:00" })]);
    await openCreateForm();
    await type(field("title"), "Созвон");
    await setRange("10:00", "11:00");
    await submit();
    expect(api.createDayTask.mock.lastCall[1]).toMatchObject({ start_time: "10:00", duration_min: 60, remind_lead_min: -1 });
    expect(api.reorderDayTasks.mock.calls).toEqual([[DAY, [1, 100, 2]]]);
    expect(texts(".day-task-title")).toEqual(["Утро", "Созвон", "Обед"]);
  });

  it("opens a fixed task with its interval and saves it across midnight", async () => {
    plans[NEXT] = [task(7, "Подъём", { start_time: "00:30" })];
    await openList([task(1, "Сон", { start_time: "22:00", duration_min: 60, status: 1, remind_lead_min: 20 })]);
    await click($(".day-task-edit"));
    expect([field("start_time").value, field("end_time").value]).toEqual(["22:00", "23:00"]);
    expect($(".task-remind-lead").value).toBe("20");
    expect($(".task-time-warning")).toBeNull();
    await type(field("end_time"), "01:00");
    expect(texts(".task-time-warning")).toEqual([
      expect.stringContaining("22:00 – 01:00 · +1 день"),
      expect.stringContaining("На это время в плане на 10 октября уже есть: «Подъём»"),
    ]);
    await submit();
    expect(api.updateDayTask.mock.lastCall).toEqual([DAY, 1, expect.objectContaining({
      start_time: "22:00", duration_min: 180, status: 1, remind_lead_min: 20,
    })]);
  });

  it.each([
    ["no end time", async () => { await setRange("10:00", ""); }, "Укажите время начала и конца"],
    ["an overlap", async () => { await setRange("12:30", "13:00"); }, "Нельзя создать задачу с временем начала 12:30 — в это время уже есть задача «Обед»"],
    ["more than 48 hours of tasks", async () => { await setDuration("47", "30"); }, "План не может продолжаться более 48 часов."],
    ["an end later than 48 hours", async () => { await setDuration("46", "00"); }, "План не может продолжаться более 48 часов от начала дня."],
  ])("does not send a task with %s", async (_name, fill, message) => {
    await openList([task(2, "Обед", { start_time: "12:00" })]);
    await openCreateForm();
    await type(field("title"), "Новая");
    await fill();
    await submit();
    expect(formError()).toBe(message);
    expect(api.createDayTask).not.toHaveBeenCalled();
  });

  const insertBefore = async (index, minutesAsked) => {
    const card = $$(".day-task-item")[index];
    card.getBoundingClientRect = () => ({ top: 0, height: 100 });
    await act(async () => card.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientY: 5 })));
    await click($(".day-hover-insert--top"));
    await type(field("title"), "Вставка");
    await setDuration(...minutesAsked);
    await submit();
  };

  it("asks before it moves a fixed task, and gives the form back on cancel", async () => {
    await openList([task(1, "Утро"), task(2, "Обед", { start_time: "07:30" })]);
    await insertBefore(1, ["01", "00"]);
    expect(api.createDayTask).not.toHaveBeenCalled();
    expect(field("title")).toBeNull();
    expect($(".conflict-modal-text").textContent).toBe(
      "Задача «Обед» зафиксирована на 07:30. Новая задача займёт это время, и начало зафиксированной задачи сдвинется на 08:00."
    );
    await click(button("Отмена"));
    expect(field("title").value).toBe("Вставка");
    await submit();
    await click(button("Добавить (сдвинет задачу)"));
    expect(api.createDayTask.mock.lastCall[1]).toMatchObject({ insert_before_id: 2, duration_min: 60 });
    expect(api.updateDayTask.mock.lastCall).toEqual([DAY, 2, expect.objectContaining({ start_time: "08:00", start_day_offset: 0 })]);
    expect(texts(".day-task-title")).toEqual(["Утро", "Вставка", "Обед"]);
  });

  it("inserts without questions when there is enough room", async () => {
    await openList([task(1, "Утро"), task(2, "Обед", { start_time: "12:00" })]);
    await insertBefore(1, ["01", "00"]);
    expect(api.createDayTask).toHaveBeenCalledTimes(1);
    expect(api.updateDayTask).not.toHaveBeenCalled();
    expect(texts(".day-task-time")).toEqual(["06:00–07:00", "07:00–08:00", "12:00–13:00"]);
  });
});

describe("category words", () => {
  const university = (keywords) => ({ id: 3, key: "university", title: "Универ", color: "#778899", icon: "tag", keywords });
  const chosen = () => $(".category-picker-trigger").textContent;
  const openWithTitle = async (title) => {
    await openCreateForm();
    await type(field("title"), title);
  };
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
  };

  beforeEach(async () => {
    const rest = await api.fetchCategories();
    api.fetchCategories.mockResolvedValue([...rest, university(["лаба", "конспект"])]);
    api.fetchCategories.mockClear();
  });

  it("pick the category of a new task without extra questions", async () => {
    await render();
    await openWithTitle("Сдать лабу");
    expect(chosen()).toContain("Универ");
    expect(container.textContent).not.toContain("Какие у тебя предметы?");
    await type(field("title"), "Обед");
    expect(chosen()).toContain("Дом");
  });

  it("do not work in a template", async () => {
    api.fetchDayTemplates.mockResolvedValue([{ id: 5, name: "Учёба", color: "#5A6FD1", tasks: [] }]);
    await render();
    await click(button("Применить шаблон"));
    await click($(".template-edit-btn"));
    await openWithTitle("Лаба");
    expect(chosen()).toContain("Дом");
    await type(field("title"), "Универ");
    expect(chosen()).toContain("Универ");
  });

  it("guesses the category again when the categories change under the form", async () => {
    const rows = await api.fetchCategories();
    const first = deferred();
    api.fetchCategories.mockReturnValueOnce(first.promise);
    await render();
    await openWithTitle("Работа");
    await act(async () => first.resolve(rows));
    expect(chosen()).toContain("Работа");
    await type(field("title"), "Отчёт");
    expect(chosen()).toContain("Дом");

    const addWord = async (word) => {
      await click($(".category-picker-trigger"));
      await click(document.querySelector(".category-picker-manage"));
      await click(document.querySelector('[aria-label="Изменить категорию Работа"]'));
      await type(document.querySelector(".category-manager-modal .keywords-field input"), word);
      const changed = rows.map((row) => (row.key === "work" ? { ...row, keywords: [word] } : row));
      api.fetchCategories.mockResolvedValue(changed);
      const buttons = [...document.querySelectorAll(".category-manager-modal button")];
      await click(buttons.find((element) => element.textContent === "Сохранить"));
      await click(buttons.find((element) => element.textContent === "Закрыть"));
    };
    api.updateCategory.mockResolvedValue({});
    await addWord("отчёт");
    expect(chosen()).toContain("Работа");

    await click($(".category-picker-trigger"));
    await click([...document.querySelectorAll('[role="option"]')].find((element) => element.textContent.includes("Дом")));
    await addWord("отчёты");
    expect(chosen()).toContain("Дом");
  });

  it("does not move a category chosen by hand", async () => {
    await render();
    await openCreateForm();
    await click($(".category-picker-trigger"));
    await click([...document.querySelectorAll('[role="option"]')].find((element) => element.textContent.includes("Работа")));
    await type(field("title"), "Лаба");
    expect(chosen()).toContain("Работа");
  });
});

it("keeps the side panel and its unsaved note when the view changes, and drops the selection by Escape", async () => {
  await openList([task(1, "Утро")]);
  const panel = $(".day-side-panel");
  await act(async () => $(".day-task-item").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  expect($(".day-list-selection-actions").textContent).toContain("Выбрано: 1");
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect($(".day-list-selection-actions")).toBeNull();
  await click(button("Таймлайн"));
  expect($(".day-side-panel")).toBe(panel);
});

describe("reordering the list", () => {
  const fire = (element, name, init) =>
    act(async () => {
      element.dispatchEvent(Object.assign(new Event(name, { bubbles: true, cancelable: true }), init));
    });
  const handle = (index) => $$(".day-task-drag-handle")[index];
  const titles = () => texts(".day-task-title");
  const rects = () => $$(".day-task-item").forEach((card) => {
    card.getBoundingClientRect = () => ({ top: 0, height: 100 });
  });
  const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(100); });
  const plain = () => [task(1, "А"), task(2, "Б"), task(3, "В")];

  it("moves a dragged task past the middle of another one and saves the order", async () => {
    await openList(plain());
    rects();
    await fire(handle(0), "dragstart");
    expect($(".day-task-trash")).not.toBeNull();
    await fire($$(".day-task-item")[2], "dragover", { clientY: 20 });
    await wait();
    expect(titles()).toEqual(["А", "Б", "В"]);
    await fire($$(".day-task-item")[2], "dragover", { clientY: 80 });
    await wait();
    expect(titles()).toEqual(["Б", "В", "А"]);
    expect($$(".day-task-item")[2].classList.contains("day-task-item--dragging")).toBe(true);
    expect(api.reorderDayTasks).not.toHaveBeenCalled();
    await fire(handle(2), "dragend");
    expect(api.reorderDayTasks.mock.calls).toEqual([[DAY, [2, 3, 1]]]);
    expect($(".day-task-trash")).toBeNull();
  });

  it("moves all selected tasks together", async () => {
    await openList(plain());
    await fire($$(".day-task-item")[1], "contextmenu");
    await fire($$(".day-task-item")[2], "contextmenu");
    rects();
    await fire(handle(2), "dragstart");
    expect($$(".day-task-item--group-dragging")).toHaveLength(2);
    await fire($$(".day-task-item")[0], "dragover", { clientY: 20 });
    await wait();
    await fire(handle(0), "dragend");
    expect(titles()).toEqual(["Б", "В", "А"]);
    expect(api.reorderDayTasks.mock.calls).toEqual([[DAY, [2, 3, 1]]]);
  });

  it("returns a single dragged task to the order given by fixed times", async () => {
    await openList([task(1, "А"), task(2, "Б", { start_time: "12:00" }), task(3, "В", { start_time: "15:00" })]);
    rects();
    await fire(handle(2), "dragstart");
    await fire($$(".day-task-item")[1], "dragover", { clientY: 20 });
    await wait();
    expect(titles()).toEqual(["А", "В", "Б"]);
    await fire(handle(1), "dragend");
    expect(api.reorderDayTasks.mock.calls).toEqual([[DAY, [1, 2, 3]]]);
    expect(titles()).toEqual(["А", "Б", "В"]);
  });

  it("reloads the day when the new order is not saved", async () => {
    api.reorderDayTasks.mockRejectedValue(new Error("502"));
    await openList(plain());
    rects();
    await fire(handle(0), "dragstart");
    await fire($$(".day-task-item")[1], "dragover", { clientY: 80 });
    await wait();
    await fire(handle(1), "dragend");
    expect(titles()).toEqual(["А", "Б", "В"]);
    expect($('[role="alert"]').textContent).toContain("Не удалось сохранить новый порядок задач.");
  });

  it("deletes selected tasks dropped on the trash and restores the plan on a failure", async () => {
    api.deleteDayTask.mockImplementation(async (_day, id) => {
      if (id === 2) throw new Error("502");
      plans[DAY] = plans[DAY].filter((row) => row.id !== id);
    });
    await openList(plain());
    await fire($$(".day-task-item")[0], "contextmenu");
    await fire($$(".day-task-item")[1], "contextmenu");
    await fire(handle(0), "dragstart");
    await fire($(".day-task-trash"), "dragover");
    expect($(".day-task-trash--active")).not.toBeNull();
    await fire($(".day-task-trash"), "drop");
    expect(api.deleteDayTask.mock.calls).toEqual([[DAY, 1], [DAY, 2]]);
    expect(titles()).toEqual(["Б", "В"]);
    expect($('[role="alert"]').textContent).toContain("Не удалось удалить все выбранные задачи.");
    expect(api.reorderDayTasks).not.toHaveBeenCalled();
  });

  it("drags by touch only after a real movement", async () => {
    await openList(plain());
    rects();
    const touch = (clientX, clientY) => ({ touches: [{ clientX, clientY }] });
    document.elementFromPoint = () => $$(".day-task-item")[1];
    await fire(handle(0), "touchstart", touch(0, 0));
    await fire(handle(0), "touchmove", touch(3, 3));
    expect($(".day-task-trash")).toBeNull();
    await fire(handle(0), "touchmove", touch(0, 80));
    await wait();
    await fire(handle(1), "touchend", touch(0, 80));
    expect(titles()).toEqual(["Б", "А", "В"]);
    expect(api.reorderDayTasks.mock.calls).toEqual([[DAY, [2, 1, 3]]]);
  });

  it("deletes a task released by touch over the trash", async () => {
    await openList(plain());
    const touch = { touches: [{ clientX: 0, clientY: 80 }] };
    document.elementFromPoint = () => $(".day-task-trash") ?? container;
    await fire(handle(0), "touchstart", { touches: [{ clientX: 0, clientY: 0 }] });
    await fire(handle(0), "touchmove", touch);
    await fire(handle(0), "touchmove", touch);
    expect($(".day-task-trash--active")).not.toBeNull();
    await fire(handle(0), "touchend", touch);
    expect(api.deleteDayTask.mock.calls).toEqual([[DAY, 1]]);
    expect(titles()).toEqual(["Б", "В"]);
  });
});

describe("templates", () => {
  const template = {
    id: 5, name: "Учёба", color: "#5A6FD1", day_start: "08:00",
    tasks: [
      { title: "Лекция", start_time: "09:00:00", start_day_offset: 0, duration_min: 90, priority: "high", category: "work" },
      { title: "Обед", duration_min: 30 },
    ],
  };
  const openTemplates = async () => { await click(button("Применить шаблон")); };

  beforeEach(() => { api.fetchDayTemplates.mockResolvedValue([template]); });

  it("saves the shown plan as a template", async () => {
    api.createDayTemplate.mockResolvedValue({});
    await openList([task(1, "Утро", { start_time: "07:00:00", category: null, order_index: 3 })]);
    await click(button("Сохранить как шаблон"));
    expect($(".save-template-modal .primary-btn").disabled).toBe(true);
    await type($("#day-template-name"), "Будни");
    await click($('.save-template-palette [aria-label="Цвет #5A6FD1"]'));
    await click($(".save-template-modal .primary-btn"));
    expect(api.createDayTemplate.mock.calls).toEqual([[{
      name: "Будни", color: "#5A6FD1",
      tasks: [{
        title: "Утро", start_time: "07:00", start_day_offset: 0, duration_min: 60,
        priority: "medium", category: null, subtasks: [],
      }],
    }]]);
    expect($(".save-template-modal")).toBeNull();
  });

  it("applies a template and takes its start of the day", async () => {
    await openList([]);
    await openTemplates();
    api.applyDayTemplate.mockImplementation(async () => {
      plans[DAY] = [task(1, "Лекция")];
      api.fetchDaySettings.mockResolvedValue({ start_time: "08:00" });
    });
    await click(button("Применить"));
    expect(api.applyDayTemplate.mock.calls).toEqual([[5, DAY]]);
    expect(texts(".day-task-time")).toEqual(["08:00–09:00"]);
    expect($(".apply-template-modal")).toBeNull();
  });

  it("asks before a template runs past midnight and refuses more than 48 hours", async () => {
    await openList([task(1, "Работа", { duration_min: 17 * 60 })]);
    await openTemplates();
    await click(button("Применить"));
    expect($(".conflict-modal-text").textContent).toContain("закончится в 01:00 · +1 день");
    expect(api.applyDayTemplate).not.toHaveBeenCalled();
    await click($$(".primary-btn").filter((element) => element.textContent === "Применить").at(-1));
    expect(api.applyDayTemplate).toHaveBeenCalledTimes(1);

    api.fetchDayTemplates.mockResolvedValue([{ ...template, tasks: [{ title: "Всё", duration_min: 32 * 60 }] }]);
    await openTemplates();
    await click(button("Применить"));
    expect(formError()).toBe("Суммарная длительность задач превышает 48 часов — шаблон не помещается в план.");
    expect(api.applyDayTemplate).toHaveBeenCalledTimes(1);
  });

  it("edits a template with local tasks and returns to the real day", async () => {
    const onTemplateModeChange = vi.fn();
    api.updateDayTemplate.mockImplementation(async (id, body) => ({ id, ...body }));
    plans[DAY] = [task(1, "Реальная")];
    await render(DAY, { onTemplateModeChange });
    await openTemplates();
    await click($(".template-edit-btn"));
    expect(onTemplateModeChange).toHaveBeenLastCalledWith(template);
    expect(texts(".day-task-title")).toEqual(["Лекция", "Обед"]);
    expect(texts(".day-task-time")).toEqual(["09:00–10:30", "10:30–11:00"]);
    expect($('.day-start-bar input[type="time"]').value).toBe("08:00");
    expect(button("Применить шаблон").disabled).toBe(true);

    await click($$(".day-task-delete")[1]);
    await openCreateForm();
    await type(field("title"), "Семинар");
    await setDuration("01", "00");
    await submit();
    await type($(".template-edit-banner-name"), " Новая учёба ");
    await click($(".day-start-tpl-check input"));
    await click(button("Сохранить шаблон"));
    expect(api.updateDayTemplate.mock.calls).toEqual([[5, {
      name: "Новая учёба", color: "#5A6FD1", day_start: "",
      tasks: [
        { title: "Лекция", start_time: "09:00", start_day_offset: 0, duration_min: 90, priority: "high", category: "work", subtasks: [] },
        { title: "Семинар", start_time: null, start_day_offset: 0, duration_min: 60, priority: "medium", category: "home", subtasks: [] },
      ],
    }]]);
    expect(onTemplateModeChange).toHaveBeenLastCalledWith(null);
    expect(texts(".day-task-title")).toEqual(["Реальная"]);
    expect($('.day-start-bar input[type="time"]').value).toBe("06:00");
    for (const request of [api.createDayTask, api.updateDayTask, api.deleteDayTask, api.reorderDayTasks]) {
      expect(request).not.toHaveBeenCalled();
    }
  });

  it("pins template tasks to the start or the end of the day", async () => {
    await render();
    await openTemplates();
    await click($(".template-edit-btn"));
    // У лекции точное время, закрепить можно только обед.
    expect($$(".template-placement")).toHaveLength(1);
    await click(button("В начало"));
    await click(button("В конец"));
    expect(button("В начало").getAttribute("aria-pressed")).toBe("false");
    await click(button("Сохранить шаблон"));
    const saved = () => api.updateDayTemplate.mock.lastCall[1].tasks.map((row) => row.placement);
    expect(saved()).toEqual([undefined, "end"]);
  });

  it("pins a template task while the reminder mode is on", async () => {
    await render();
    await click($(".day-remind-mode-btn"));
    await openTemplates();
    await click($(".template-edit-btn"));
    await click(button("В начало"));
    expect(button("В начало").getAttribute("aria-pressed")).toBe("true");
    await click($(".day-task-item"));
    expect($(".day-task-item").className).not.toContain("remind");
    await click(button("Сохранить шаблон"));
    expect(api.updateDayTemplate.mock.lastCall[1].tasks.map((row) => row.placement)).toEqual([undefined, "start"]);
  });

  it("leaves the template without saving on cancel", async () => {
    await openList([task(1, "Реальная")]);
    await openTemplates();
    await click($(".template-edit-btn"));
    await click(button("Отмена"));
    expect(texts(".day-task-title")).toEqual(["Реальная"]);
    expect(api.updateDayTemplate).not.toHaveBeenCalled();
  });
});
