import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InboxPage from "./InboxPage";
import { assignInboxToDay, assignInboxToWeek, createInboxTask, deleteInboxTask, fetchInboxTasks, updateInboxTask } from "../../api/inbox";
import { fetchCategories } from "../../api/tasks";

vi.mock("../../api/inbox", () => ({
  fetchInboxTasks: vi.fn(),
  deleteInboxTask: vi.fn(),
  createInboxTask: vi.fn(),
  updateInboxTask: vi.fn(),
  assignInboxToDay: vi.fn(),
  assignInboxToWeek: vi.fn(),
}));
vi.mock("../../api/tasks", () => ({ fetchCategories: vi.fn().mockResolvedValue([]) }));
vi.mock("../../components/categories/CategoryManagerModal", () => ({ default: () => null }));

let container;
let root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  fetchCategories.mockResolvedValue([]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  fetchInboxTasks.mockResolvedValue([
    { id: 42, title: "Не потерять задачу", priority: "medium", created_at: "2026-09-07T10:00:00Z" },
  ]);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps the task on deletion failure and removes it after a successful retry", async () => {
  deleteInboxTask.mockRejectedValueOnce(new Error("Ошибка удаления"));
  deleteInboxTask.mockResolvedValueOnce({ ok: true });
  await act(async () => root.render(<MemoryRouter><InboxPage /></MemoryRouter>));
  expect(container.textContent).toContain("Не потерять задачу");

  await act(async () => container.querySelector('button[title="Удалить"]').click());
  expect(deleteInboxTask).toHaveBeenCalledWith(42);
  expect(container.textContent).toContain("Не потерять задачу");
  expect(container.querySelector('[role="alert"]').textContent).toBe("Ошибка удаления");

  await act(async () => container.querySelector('button[title="Удалить"]').click());
  expect(deleteInboxTask).toHaveBeenCalledTimes(2);
  expect(container.textContent).not.toContain("Не потерять задачу");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("hides completed tasks until expanded and combines category and text filters", async () => {
  fetchInboxTasks.mockResolvedValue([
    {id:1,title:"Прочесть книгу",category:"study",description:"По математике"},
    {id:2,title:"Купить книгу",category:"home"},
    {id:3,title:"Законченная книга",category:"study",completed_at:"2026-10-03T12:00:00Z"},
  ]);
  fetchCategories.mockResolvedValue([{key:"study",title:"Учёба"},{key:"home",title:"Дом"}]);
  await act(async () => root.render(<MemoryRouter><InboxPage /></MemoryRouter>));
  expect(container.textContent).not.toContain("Законченная книга");
  await act(async () => container.querySelector('.ui-disclosure').click());
  expect(container.textContent).toContain("Законченная книга");
  await act(async () => container.querySelector('[aria-label="Фильтр по категории"]').click());
  await act(async () => [...document.querySelectorAll('[role="option"]')].find(option => option.textContent === "Учёба").click());
  const search = container.querySelector('input[type="search"]');
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(search,"математике"); search.dispatchEvent(new Event("input",{bubbles:true})); });
  expect(container.textContent).toContain("Прочесть книгу");
  expect(container.textContent).not.toContain("Купить книгу");
  expect(container.textContent).not.toContain("Законченная книга");
});

const setValue = (element, value) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
});
const renderPage = () => act(async () => root.render(<MemoryRouter><InboxPage /></MemoryRouter>));
const submitForm = () => act(async () => container.querySelector(".task-modal form").requestSubmit());

it("clears the description and category on edit and leaves subtasks alone", async () => {
  fetchInboxTasks.mockResolvedValue([
    { id: 1, title: "Купить", description: "старое", category: "study", priority: "medium", subtasks: [{ id: 1, title: "хлеб" }] },
  ]);
  fetchCategories.mockResolvedValue([{ key: "study", title: "Учёба" }]);
  updateInboxTask.mockResolvedValue({ id: 1, title: "Купить", priority: "medium" });
  await renderPage();
  await act(async () => container.querySelector('button[title="Редактировать"]').click());
  await setValue(container.querySelector(".inbox-textarea"), "");
  await act(async () => container.querySelector('.task-modal [aria-label="Категория"]').click());
  await act(async () => [...document.querySelectorAll('[role="option"]')].find((option) => option.textContent === "Без категории").click());
  await submitForm();
  expect(updateInboxTask).toHaveBeenCalledWith(1, { title: "Купить", description: "", priority: "medium", category: "" });
});

describe.each([["day", assignInboxToDay], ["week", assignInboxToWeek]])("assigning to a %s", (kind, assign) => {
  const confirmButton = () => container.querySelector(".task-modal .week-add-btn");
  const cancelButton = () => container.querySelector(".task-modal .modal-cancel-btn");
  const click = (element) => act(async () => element.click());

  it("sends one request and stays open until it finishes", async () => {
    let finish;
    assign.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await renderPage();
    await click(container.querySelector(`.inbox-assign-btn--${kind}`));
    await click(confirmButton());
    await click(confirmButton());
    await click(container.querySelector(".task-modal-backdrop"));
    expect(assign).toHaveBeenCalledTimes(1);
    expect(confirmButton()).not.toBeNull();
    await act(async () => finish({}));
    expect(confirmButton()).toBeNull();
    expect(container.textContent).toContain("В плане");
  });

  it("shows the reason in the dialog when it fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    assign.mockRejectedValue(new TypeError("Failed to fetch"));
    await renderPage();
    await click(container.querySelector(`.inbox-assign-btn--${kind}`));
    await click(confirmButton());
    expect(container.querySelector('.task-modal [role="alert"]').textContent).toContain("Не удалось назначить задачу");
    expect(confirmButton().disabled).toBe(false);
    expect(container.textContent).not.toContain("В плане");

    await click(cancelButton());
    await click(container.querySelector(`.inbox-assign-btn--${kind}`));
    expect(container.querySelector('.task-modal [role="alert"]')).toBeNull();
  });
});

it("does not show a failed load as an empty inbox and lets the user retry", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchInboxTasks.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await renderPage();
  expect(container.textContent).not.toContain("Входящие пусты");
  expect(container.querySelector('[role="alert"]').textContent).toContain("Не удалось загрузить входящие");

  await act(async () => [...container.querySelectorAll("button")].find((el) => el.textContent === "Повторить").click());
  expect(container.textContent).toContain("Не потерять задачу");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("shows inbox tasks when only the categories fail to load", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  fetchCategories.mockRejectedValue(new TypeError("Failed to fetch"));
  await renderPage();
  expect(container.textContent).toContain("Не потерять задачу");
});

it("keeps the form open with the reason when saving fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  createInboxTask.mockRejectedValue(new TypeError("Failed to fetch"));
  await renderPage();
  await act(async () => container.querySelector('button[title="Добавить во входящие"]').click());
  await setValue(container.querySelector('.task-modal input[type="text"]'), "Новая");
  await submitForm();
  expect(container.querySelector('.task-modal [role="alert"]').textContent).toContain("Не удалось сохранить задачу");
  expect(container.querySelector('.task-modal input[type="text"]').value).toBe("Новая");
});

it("assigns to the week of the chosen Monday in a time zone west of UTC", async () => {
  vi.stubEnv("TZ", "America/New_York");
  try {
    expect(new Date(2026, 11, 21).getTimezoneOffset()).toBe(300);
    assignInboxToWeek.mockResolvedValue({});
    await renderPage();
    await act(async () => container.querySelector(".inbox-assign-btn--week").click());
    await setValue(container.querySelector('.task-modal input[type="date"]'), "2026-12-21");
    await act(async () => container.querySelector(".task-modal .week-add-btn").click());
    expect(assignInboxToWeek).toHaveBeenCalledWith(42, "2026-12-21");
  } finally {
    vi.unstubAllEnvs();
  }
});
