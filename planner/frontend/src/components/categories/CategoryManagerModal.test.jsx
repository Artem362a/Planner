import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CategoryManagerModal from "./CategoryManagerModal";
import { createCategory, deleteCategory, updateCategory } from "../../api/tasks";

vi.mock("../../api/tasks", () => ({
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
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
