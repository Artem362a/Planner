import { apiRequest } from "./client";

export function fetchReminders() {
  return apiRequest("/reminders", "Failed to fetch reminders");
}

export function createReminder(body) {
  return apiRequest("/reminders", "Failed to create reminder", { method: "POST", body });
}

export function deleteReminder(reminderId) {
  return apiRequest(`/reminders/${reminderId}`, "Failed to delete reminder", { method: "DELETE" });
}

export function snoozeReminder(reminderId, minutes) {
  return apiRequest(`/reminders/${reminderId}/snooze`, "Failed to snooze reminder", {
    method: "POST",
    body: { minutes },
  });
}
