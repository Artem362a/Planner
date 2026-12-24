import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CategoryManagerModal from "./CategoryManagerModal";
import { createCategory, deleteCategory, fetchCategories, updateCategory } from "../../api/tasks";

vi.mock("../../api/tasks", () => ({
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
  fetchCategories: vi.fn(),
}));

let container;
let root;
let onCategoriesChanged;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.resetAllMocks();
  window.confirm.mockReturnValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  onCategoriesChanged = vi.fn().mockResolvedValue();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const q = (selector) => container.querySelector(selector);
const click = (element) => act(async () => element.click());
const button = (name) => [...container.querySelectorAll("button")].find((el) => el.textContent.trim() === name);
const titleInput = () => q('[aria-label="Название категории"]');
const setTitle = (value) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(titleInput(), value);
  titleInput().dispatchEvent(new Event("input", { bubbles: true }));
});
const render = () => act(async () => root.render(
  <CategoryManagerModal
    categories={{ study: { id: 1, title: "Учёба", color: "#9B7BE8", icon: "tag" } }}
    onClose={() => {}}
    onCategoriesChanged={onCategoriesChanged}
    portalTarget={container}
  />
));

it("shows why a category was not created, changed or deleted", async () => {
  const down = new TypeError("Failed to fetch");
  createCategory.mockRejectedValue(down);
  updateCategory.mockRejectedValue(down);
  deleteCategory.mockRejectedValue(down);
  await render();

  await click(q(".category-manager-delete-btn"));
  expect(q('[role="alert"]').textContent).toBe("Не удалось удалить категорию");

  await click(q(".category-manager-edit-btn"));
  expect(q('[role="alert"]')).toBeNull();
  await click(button("Сохранить"));
  expect(q('[role="alert"]').textContent).toBe("Не удалось сохранить категорию");
  await click(button("Отмена"));

  await click(button("+ Новая категория"));
  await setTitle("Дом");
  await click(button("Сохранить"));
  expect(q('[role="alert"]').textContent).toBe("Не удалось создать категорию");
  expect(titleInput().value).toBe("Дом");
  expect(onCategoriesChanged).not.toHaveBeenCalled();
});

it("does not offer to create the category again when only the list refresh fails", async () => {
  createCategory.mockResolvedValue({});
  onCategoriesChanged.mockRejectedValue(new TypeError("Failed to fetch"));
  await render();
  await click(button("+ Новая категория"));
  await setTitle("Дом");
  await click(button("Сохранить"));
  expect(titleInput()).toBeNull();
  expect(q('[role="alert"]').textContent).toBe("Изменения сохранены, но список категорий не обновился");
});

it("sends one request on a double click", async () => {
  createCategory.mockImplementation(() => new Promise(() => {}));
  await render();
  await click(button("+ Новая категория"));
  await setTitle("Дом");
  await click(button("Сохранить"));
  await click(button("Сохранить"));
  expect(createCategory).toHaveBeenCalledTimes(1);
});

it("updates a category once on a double click", async () => {
  updateCategory.mockImplementation(() => new Promise(() => {}));
  await render();
  await click(q(".category-manager-edit-btn"));
  await click(button("Сохранить"));
  await click(button("Сохранить"));
  expect(updateCategory).toHaveBeenCalledTimes(1);
});

it("does not let another form open while a category is being saved", async () => {
  let finish;
  updateCategory.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await render();
  await click(q(".category-manager-edit-btn"));
  await click(button("Сохранить"));
  await click(button("Отмена"));
  expect(titleInput()).not.toBeNull();
  await act(async () => finish());
  expect(titleInput()).toBeNull();

  createCategory.mockImplementation(() => new Promise(() => {}));
  await click(button("+ Новая категория"));
  await setTitle("Дом");
  await click(button("Сохранить"));
  await click(button("Отмена"));
  await click(q(".category-manager-edit-btn"));
  expect(titleInput().value).toBe("Дом");
});

it("names the category buttons and exposes the chosen colour and icon", async () => {
  await render();
  expect(q(".category-manager-edit-btn").getAttribute("aria-label")).toBe("Изменить категорию Учёба");
  expect(q(".category-manager-delete-btn").getAttribute("aria-label")).toBe("Удалить категорию Учёба");
  await click(q(".category-manager-edit-btn"));
  const pressed = () => [...container.querySelectorAll('[aria-pressed="true"]')].map((el) => el.getAttribute("aria-label"));
  expect(pressed()).toEqual(["Лавандовый"]);
  const icon = q(".category-icon-picker-trigger");
  expect(icon.getAttribute("aria-expanded")).toBe("false");
  await click(icon);
  expect(icon.getAttribute("aria-expanded")).toBe("true");
  expect(pressed()).toHaveLength(2);
});

const wordInput = () => q(".keywords-field input");
const setWords = (value) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(wordInput(), value);
  wordInput().dispatchEvent(new Event("input", { bubbles: true }));
});
const chips = () => [...container.querySelectorAll(".keywords-list span")].map((el) => el.textContent);
const renderWithWords = (keywords) => act(async () => root.render(
  <CategoryManagerModal
    categories={{ study: { id: 1, title: "Учёба", color: "#9B7BE8", icon: "tag", keywords } }}
    onClose={() => {}}
    onCategoriesChanged={onCategoriesChanged}
    portalTarget={container}
  />
));

it("edits the words of a category, including the ones typed but not added", async () => {
  updateCategory.mockResolvedValue({});
  fetchCategories.mockResolvedValue([{ id: 1, keywords: ["лаба", "конспект"] }]);
  await renderWithWords(["лаба", "конспект"]);
  await click(q(".category-manager-edit-btn"));
  expect(container.querySelector(`label[for="${wordInput().id}"]`).textContent).toBe("Слова в названии задачи");
  expect(chips()).toEqual(["лаба", "конспект"]);
  await click(q('[aria-label="Удалить слово лаба"]'));
  expect(document.activeElement.getAttribute("aria-label")).toBe("Удалить слово конспект");
  await setWords("ТЗИ, тзи");
  await act(async () => wordInput().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(chips()).toEqual(["конспект", "ТЗИ"]);
  expect(wordInput().value).toBe("");
  await setWords("РКП");
  await click(button("Сохранить"));
  expect(updateCategory.mock.calls).toEqual([[1, expect.objectContaining({ keywords: ["конспект", "ТЗИ", "РКП"] })]]);
  expect(onCategoriesChanged).toHaveBeenCalledTimes(1);
});

it("does not send words that were not touched", async () => {
  updateCategory.mockResolvedValue({});
  await renderWithWords(["лаба"]);
  await click(q(".category-manager-edit-btn"));
  await click(button("Сохранить"));
  expect(updateCategory.mock.calls).toEqual([[1, { title: "Учёба", color: "#9B7BE8", icon: "tag" }]]);
});

it("creates a category with words and starts the next one without them", async () => {
  createCategory.mockResolvedValue({});
  await renderWithWords(["лаба"]);
  await click(button("+ Новая категория"));
  expect(chips()).toEqual([]);
  await setTitle("Дом");
  await setWords("уборка, стирка");
  await click(button("Сохранить"));
  expect(createCategory.mock.calls).toEqual([[expect.objectContaining({ title: "Дом", keywords: ["уборка", "стирка"] })]]);
  await click(button("+ Новая категория"));
  expect([chips(), wordInput().value]).toEqual([[], ""]);
});

it("explains the limits of words and keeps the typed text", async () => {
  await renderWithWords(["лаба"]);
  await click(q(".category-manager-edit-btn"));
  await setWords("я".repeat(101));
  await click(button("Сохранить"));
  expect(q('[role="alert"]').textContent).toBe("Слово не должно быть длиннее 100 символов");
  expect(wordInput().value).toHaveLength(101);
  expect(updateCategory).not.toHaveBeenCalled();
});

it("applies the changes to the words saved elsewhere in the meantime", async () => {
  updateCategory.mockResolvedValue({});
  fetchCategories.mockResolvedValue([{ id: 2, keywords: ["чужое"] }, { id: 1, keywords: ["лаба", "конспект", "ТЗИ"] }]);
  await renderWithWords(["лаба", "конспект"]);
  await click(q(".category-manager-edit-btn"));
  // Список обновился под открытой формой — новые слова не считаются удалёнными.
  await renderWithWords(["лаба", "конспект", "ТЗИ"]);
  await click(q('[aria-label="Удалить слово лаба"]'));
  await setWords("РКП, тзи");
  await click(button("Сохранить"));
  expect(updateCategory.mock.calls).toEqual([[1, expect.objectContaining({ keywords: ["конспект", "ТЗИ", "РКП"] })]]);
});

it("does not save the words when the fresh ones could not be loaded or leave no room", async () => {
  fetchCategories.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await renderWithWords([]);
  await click(q(".category-manager-edit-btn"));
  await setWords("РКП");
  await click(button("Сохранить"));
  expect(q('[role="alert"]').textContent).toBe("Не удалось сохранить категорию");
  fetchCategories.mockResolvedValue([{ id: 1, keywords: Array.from({ length: 100 }, (_, i) => `слово${i}`) }]);
  await click(button("Сохранить"));
  expect(q('[role="alert"]').textContent).toBe("У категории может быть не больше 100 слов");
  expect(updateCategory).not.toHaveBeenCalled();
  expect(wordInput().value).toBe("РКП");
});
