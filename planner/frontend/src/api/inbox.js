import { apiRequest } from "./client";

export function fetchInboxTasks() {
  return apiRequest("/inbox", "Failed to fetch inbox tasks");
}

export function createInboxTask(body) {
  return apiRequest("/inbox", "Failed to create inbox task", { method: "POST", body });
}

export function updateInboxTask(taskId, body) {
  return apiRequest(`/inbox/${taskId}`, "Failed to update inbox task", { method: "PATCH", body });
}

export function deleteInboxTask(taskId) {
  return apiRequest(`/inbox/${taskId}`, "Failed to delete inbox task", { method: "DELETE" });
}

export function assignInboxToDay(taskId, day) {
  return apiRequest(`/inbox/${taskId}/assign-day`, "Failed to assign inbox task to day", {
    method: "POST",
    body: { day },
  });
}

export function assignInboxToWeek(taskId, weekStart) {
  return apiRequest(`/inbox/${taskId}/assign-week`, "Failed to assign inbox task to week", {
    method: "POST",
    body: { week_start: weekStart },
  });
}
