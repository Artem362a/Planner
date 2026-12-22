/* global process */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import NotificationsBell from "./NotificationsBell";
import { deleteNotification, fetchMyNotifications } from "../api/notifications";
import { deleteReminder, fetchReminders } from "../api/reminders";
import { fetchGoals } from "../api/goals";
import { fetchOverdueTasks } from "../api/tasks";

vi.mock("../api/goals", () => ({ fetchGoals: vi.fn() }));
vi.mock("../api/tasks", () => ({ fetchOverdueTasks: vi.fn() }));
vi.mock("../api/notifications", () => ({
  fetchMyNotifications: vi.fn(),
  markAllNotificationsRead: vi.fn().mockResolvedValue({}),
  deleteNotification: vi.fn(),
}));
vi.mock("../api/reminders", () => ({
  fetchReminders: vi.fn(),
  createReminder: vi.fn(),
  deleteReminder: vi.fn(),
  snoozeReminder: vi.fn(),
}));

let container, root;
const originalTz = process.env.TZ;
const click = (selector) => act(async () => container.querySelector(selector).click());

async function openBell() {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<MemoryRouter><NotificationsBell /></MemoryRouter>));
  await click(".header-bell-btn");
}

async function closeBell() {
  await act(async () => root.unmount());
  container.remove();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  localStorage.clear();
  fetchGoals.mockResolvedValue([]);
  fetchOverdueTasks.mockResolvedValue([]);
  fetchMyNotifications.mockResolvedValue([]);
});

afterEach(async () => {
  await closeBell();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

it("keeps a reminder and reports the error when deletion fails, then removes it on retry", async () => {
  fetchReminders.mockResolvedValue([{ id: 7, text: "Позвонить врачу", remind_at: "2099-01-01T10:00", kind: "custom" }]);
  await openBell();
  await click('button[title="Напоминания"]');

  deleteReminder.mockRejectedValueOnce(new Error("Failed to delete reminder"));
  await click('[aria-label="Удалить напоминание"]');
  expect(container.textContent).toContain("Позвонить врачу");
  expect(container.textContent).toContain("Не удалось удалить напоминание");

  deleteReminder.mockResolvedValueOnce({ message: "Reminder deleted" });
  await click('[aria-label="Удалить напоминание"]');
  expect(container.textContent).not.toContain("Позвонить врачу");
  expect(container.textContent).not.toContain("Не удалось удалить");
});

it("removes a reminder that is already deleted elsewhere", async () => {
  fetchReminders.mockResolvedValue([{ id: 7, text: "Позвонить врачу", remind_at: "2099-01-01T10:00", kind: "custom" }]);
  await openBell();
  await click('button[title="Напоминания"]');
  deleteReminder.mockRejectedValueOnce(Object.assign(new Error("Reminder not found"), { status: 404 }));
  await click('[aria-label="Удалить напоминание"]');
  expect(container.textContent).not.toContain("Позвонить врачу");
  expect(container.textContent).not.toContain("Не удалось удалить");
});

it("keeps a server notification when deletion fails, then removes it on retry", async () => {
  fetchMyNotifications.mockResolvedValue([
    { id: 5, title: "Ответ на отзыв", message: "Спасибо", created_at: "2026-09-07T10:00:00", is_read: true },
  ]);
  await openBell();

  deleteNotification.mockRejectedValueOnce(new Error("Failed to delete notification"));
  await click('[aria-label="Удалить уведомление"]');
  expect(container.textContent).toContain("Ответ на отзыв");

  deleteNotification.mockResolvedValueOnce({});
  await click('[aria-label="Удалить уведомление"]');
  expect(deleteNotification).toHaveBeenCalledTimes(2);
  expect(container.textContent).not.toContain("Ответ на отзыв");
});

it("removes a server notification that is already deleted elsewhere", async () => {
  fetchMyNotifications.mockResolvedValue([
    { id: 5, title: "Ответ на отзыв", message: "Спасибо", created_at: "2026-09-07T10:00:00", is_read: true },
  ]);
  await openBell();
  deleteNotification.mockRejectedValueOnce(Object.assign(new Error("Notification not found"), { status: 404 }));
  await click('[aria-label="Удалить уведомление"]');
  expect(container.textContent).not.toContain("Ответ на отзыв");
});

it("dismisses a locally built notification at once and remembers it", async () => {
  fetchOverdueTasks.mockResolvedValue([{ id: 1 }]);
  await openBell();
  await click('[aria-label="Удалить уведомление"]');
  expect(container.textContent).not.toContain("Просроченные задачи");
  expect(deleteNotification).not.toHaveBeenCalled();
  await closeBell();

  await openBell();
  expect(container.textContent).not.toContain("Просроченные задачи");
});

it.each([
  ["day", "ежедневную цель"],
  ["week", "еженедельную цель"],
  ["month", "ежемесячную цель"],
])("names the period of a goal repeated every %s", async (repeat_unit, label) => {
  fetchGoals.mockResolvedValue([{ id: 1, title: "Зарядка", status: "active", goal_type: "recurring", repeat_unit }]);
  await openBell();
  expect(container.textContent).toContain(`${label} «Зарядка»`);
});

it("shows a dismissed overdue notice again after local midnight, not after UTC midnight", async () => {
  process.env.TZ = "Europe/Samara";
  fetchOverdueTasks.mockResolvedValue([{ id: 1 }]);
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-07T12:00:00+04:00") });
  await openBell();
  await click('[aria-label="Удалить уведомление"]');
  await closeBell();

  vi.setSystemTime(new Date("2026-09-07T23:00:00+04:00"));
  await openBell();
  expect(container.textContent).not.toContain("Просроченные задачи");
  await closeBell();

  vi.setSystemTime(new Date("2026-09-08T01:00:00+04:00"));
  await openBell();
  expect(container.textContent).toContain("Просроченные задачи");
});

it("tells whether the panel is open", async () => {
  await openBell();
  const bell = container.querySelector(".header-bell-btn");
  expect(bell.getAttribute("aria-expanded")).toBe("true");
  await click(".header-bell-btn");
  expect(bell.getAttribute("aria-expanded")).toBe("false");
});
