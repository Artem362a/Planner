import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AccountPage from "./AccountPage";
import { updateHomeSettings, updateProfile, updateReminderSettings, updateTheme, uploadAvatar } from "../../api/auth";

vi.mock("../../api/auth", () => ({
  deleteAccount: vi.fn(),
  exportAccountData: vi.fn(),
  fetchSessions: vi.fn().mockResolvedValue([]),
  removeToken: vi.fn(),
  revokeOtherSessions: vi.fn(),
  revokeSession: vi.fn(),
  updateDayStart: vi.fn(),
  updateHomeSettings: vi.fn(),
  updateReminderSettings: vi.fn(),
  updatePassword: vi.fn(),
  updateProfile: vi.fn(),
  updateTheme: vi.fn(),
  uploadAvatar: vi.fn(),
  fetchTelegramStatus: vi.fn().mockResolvedValue({ linked: false }),
  requestTelegramLinkCode: vi.fn(),
  unlinkTelegram: vi.fn(),
}));
vi.mock("../../api/tasks", () => ({ fetchCategories: vi.fn().mockResolvedValue([]) }));
vi.mock("../../components/categories/CategoryManagerModal", () => ({ default: () => null }));
vi.mock("../../components/schedule/ScheduleSettings", () => ({ default: () => null }));

const USER = {
  id: 1, username: "old-name", email: "user@example.com", avatar: "preset:mint:#2dd4bf:#b8f7d4", theme: "light",
  default_day_start_time: "06:00", task_reminder_lead_min: 10, reminder_repeat_min: 30, reminder_repeat_max: 3, goal_deadline_days: 3,
};

let container, root;

function Page() {
  const [user, setUser] = useState(USER);
  return <MemoryRouter><AccountPage user={user} onUserUpdate={setUser} /></MemoryRouter>;
}

const click = (element) => act(async () => element.click());
const nameInput = () => container.querySelector('input[minlength="2"]');
const submit = (input) => act(async () => input.closest("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
const type = (input, value) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const openSection = (title) => click(
  [...container.querySelectorAll("button.account-section-toggle")].find((el) => el.textContent.includes(title))
);

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Page />));
  await openSection("Ник и аватарка");
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("keeps the typed username when another field of the user changes", async () => {
  await type(nameInput(), "new-name");

  updateTheme.mockResolvedValue({ ...USER, theme: "dark" });
  await openSection("Тема оформления");
  await click(container.querySelectorAll(".account-theme-btn")[1]);
  expect(container.querySelector(".account-theme-btn--active").textContent).toContain("Тёмная");
  expect(nameInput().value).toBe("new-name");

  uploadAvatar.mockResolvedValue({ ...USER, theme: "dark", avatar: "/uploads/a.png" });
  const input = container.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "a.png", { type: "image/png" })] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(container.querySelector('img[src="/uploads/a.png"]')).not.toBeNull();
  expect(nameInput().value).toBe("new-name");
});

it("saves each home page switch on its own and keeps it off after a failure", async () => {
  await openSection("Главная страница");
  const [titles, cards] = ["home_titles_hidden", "home_cards_clickable"].map(
    (name) => container.querySelector(`input[name="${name}"]`)
  );
  updateHomeSettings.mockResolvedValueOnce({ ...USER, home_titles_hidden: true });
  await click(titles);
  expect(updateHomeSettings).toHaveBeenLastCalledWith({ home_titles_hidden: true });
  expect([titles.checked, cards.checked]).toEqual([true, false]);

  updateHomeSettings.mockRejectedValueOnce(new Error("Нет связи"));
  await click(cards);
  expect(updateHomeSettings).toHaveBeenLastCalledWith({ home_cards_clickable: true });
  expect(cards.checked).toBe(false);
  expect(container.textContent).toContain("Нет связи");

  updateHomeSettings.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await click(cards);
  expect(container.querySelector('[role="alert"]').textContent).toBe("Не удалось сохранить настройку");
});

it("shows the saved values even when they equal the previous ones", async () => {
  updateProfile.mockResolvedValue({ ...USER });
  await type(nameInput(), "old-name ");
  await submit(nameInput());
  expect(nameInput().value).toBe("old-name");
});

it("keeps unsaved reminder settings when the profile is saved, and shows the saved ones", async () => {
  await openSection("Напоминания");
  const field = () => container.querySelector('input[type="number"]');
  await type(field(), "45");
  updateProfile.mockResolvedValue({ ...USER, username: "new-name" });
  await type(nameInput(), "new-name");
  await submit(nameInput());
  expect(field().value).toBe("45");

  // An empty field is saved as 0; the second save does not change the user object's value.
  updateReminderSettings.mockResolvedValue({ ...USER, username: "new-name", task_reminder_lead_min: 0 });
  for (let attempt = 0; attempt < 2; attempt++) {
    await type(field(), "");
    await submit(field());
    expect(field().value).toBe("0");
  }
});
