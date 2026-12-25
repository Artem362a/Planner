import { apiRequest } from "./client";

function notifyDayTasksChanged(dayString) {
  window.dispatchEvent(
    new CustomEvent("day-tasks-changed", { detail: { dayString } })
  );
}

export function fetchDayTasks(dayString) {
  return apiRequest(`/day/${dayString}`, "Failed to fetch day tasks");
}

export async function createDayTask(dayString, task) {
  const data = await apiRequest(`/day/${dayString}/tasks`, "Failed to create day task", {
    method: "POST",
    body: task,
  });
  notifyDayTasksChanged(dayString);
  return data;
}

export async function updateDayTask(dayString, taskId, task) {
  const data = await apiRequest(`/day/${dayString}/tasks/${taskId}`, "Failed to update day task", {
    method: "PATCH",
    body: task,
  });
  notifyDayTasksChanged(dayString);
  return data;
}

// Сколько сделано в этот день по объёмной задаче недели (абсолютное значение за день).
export async function logDayTaskVolume(dayString, taskId, done) {
  const data = await apiRequest(`/day/${dayString}/tasks/${taskId}/volume`, "Failed to save progress", {
    method: "PUT",
    body: { done },
  });
  notifyDayTasksChanged(dayString);
  return data;
}

export async function deleteDayTask(dayString, taskId) {
  const data = await apiRequest(`/day/${dayString}/tasks/${taskId}`, "Failed to delete day task", {
    method: "DELETE",
  });
  notifyDayTasksChanged(dayString);
  return data;
}

export async function reorderDayTasks(dayString, orderedIds) {
  const data = await apiRequest(`/day/${dayString}/reorder`, "Failed to reorder day tasks", {
    method: "POST",
    body: { ordered_ids: orderedIds },
  });
  notifyDayTasksChanged(dayString);
  return data;
}

// Перенести все незакрытые задачи дня на следующий день. Возвращает { moved, target }.
export async function carryOverUnfinished(dayString) {
  const data = await apiRequest(`/day/${dayString}/carry-over`, "Failed to carry over tasks", {
    method: "POST",
  });
  notifyDayTasksChanged(dayString);
  return data;
}

export function fetchDaySettings(dayString) {
  return apiRequest(`/day/${dayString}/settings`, "Failed to fetch day settings");
}

export function saveDaySettings(dayString, startTime) {
  return apiRequest(`/day/${dayString}/settings`, "Failed to save day settings", {
    method: "PUT",
    body: { start_time: startTime },
  });
}

export function fetchDayTemplates() {
  return apiRequest("/day-templates", "Failed to fetch day templates");
}

export function createDayTemplate(body) {
  return apiRequest("/day-templates", "Failed to create day template", { method: "POST", body });
}

export function applyDayTemplate(templateId, dayString) {
  return apiRequest(`/day-templates/${templateId}/apply/${dayString}`, "Failed to apply day template", {
    method: "POST",
  });
}

export function updateDayTemplate(templateId, body) {
  return apiRequest(`/day-templates/${templateId}`, "Failed to update day template", {
    method: "PATCH",
    body,
  });
}

export function deleteDayTemplate(templateId) {
  return apiRequest(`/day-templates/${templateId}`, "Failed to delete day template", {
    method: "DELETE",
  });
}

export function fetchCategories() {
  return apiRequest("/categories", "Failed to fetch categories");
}

export function createCategory(body) {
  return apiRequest("/categories", "Failed to create category", { method: "POST", body });
}

export function updateCategory(categoryId, body) {
  return apiRequest(`/categories/${categoryId}`, "Failed to update category", {
    method: "PATCH",
    body,
  });
}

export function deleteCategory(categoryId) {
  return apiRequest(`/categories/${categoryId}`, "Failed to delete category", { method: "DELETE" });
}

export function fetchWeekTemplates() {
  return apiRequest("/week-templates", "Failed to fetch week templates");
}

export function createWeekTemplate(body) {
  return apiRequest("/week-templates", "Failed to create week template", { method: "POST", body });
}

export function applyWeekTemplate(templateId, weekStart) {
  return apiRequest(`/week-templates/${templateId}/apply`, "Failed to apply week template", {
    method: "POST",
    body: { week_start: weekStart },
  });
}

export function updateWeekTemplate(templateId, body) {
  return apiRequest(`/week-templates/${templateId}`, "Failed to update week template", {
    method: "PATCH",
    body,
  });
}

export function deleteWeekTemplate(templateId) {
  return apiRequest(`/week-templates/${templateId}`, "Failed to delete week template", {
    method: "DELETE",
  });
}

export function fetchWeekImportCandidates(day, daysAhead = 2, daysBack = 7) {
  return apiRequest(
    `/week-import-candidates/${day}?days_ahead=${daysAhead}&days_back=${daysBack}`,
    "Failed to fetch week import candidates"
  );
}

export function importWeekTasksToDay(targetDay, items) {
  return apiRequest("/day/import-week-tasks", "Failed to import week tasks", {
    method: "POST",
    body: {
      target_day: targetDay,
      items,
    },
  });
}

export function fetchWeekTasks(weekStart) {
  return apiRequest(`/week-tasks?week_start=${weekStart}`, "Failed to fetch week tasks");
}

export async function fetchImportantWeekTasks(weekStart, { fallbackToPending = false } = {}) {
  const fallbackQuery = fallbackToPending ? "&fallback_to_pending=true" : "";
  return apiRequest(
    `/week-tasks/important?week_start=${weekStart}${fallbackQuery}`,
    "Failed to fetch important week tasks"
  );
}

export function createWeekTask(body) {
  return apiRequest("/week-tasks", "Failed to create week task", { method: "POST", body });
}

export function deleteWeekTask(taskId) {
  return apiRequest(`/week-tasks/${taskId}`, "Failed to delete week task", { method: "DELETE" });
}

export function reorderWeekTasks(orderedIds) {
  return apiRequest("/week-tasks/reorder", "Failed to reorder week tasks", {
    method: "POST",
    body: { ordered_ids: orderedIds },
  });
}

export function updateWeekTask(taskId, body) {
  return apiRequest(`/week-tasks/${taskId}`, "Failed to update week task", {
    method: "PATCH",
    body,
  });
}

export function setWeekTaskWeekStatus(taskId, weekStart, status) {
  return apiRequest(`/week-tasks/${taskId}/week-status`, "Failed to set week task week status", {
    method: "PUT",
    body: { week_start: weekStart, status },
  });
}

// Перенос или растягивание обычной задачи. from_* — даты, которые видел клиент:
// если задачу успели изменить в другом месте, сервер откажет.
export function setWeekTaskDates(taskId, body) {
  return apiRequest(`/week-tasks/${taskId}/dates`, "Failed to move week task", {
    method: "PUT",
    body,
  });
}

// Перенос одного дня повторяющейся задачи внутри недели (from_day и to_day — даты).
export function moveWeekTaskDay(taskId, body) {
  return apiRequest(`/week-tasks/${taskId}/move-day`, "Failed to move week task day", {
    method: "PUT",
    body,
  });
}

// Растягивание полоски повторяющейся задачи: add и remove — даты одной недели.
export function setWeekTaskRepeatDays(taskId, body) {
  return apiRequest(`/week-tasks/${taskId}/repeat-days`, "Failed to change week task repeat days", {
    method: "PUT",
    body,
  });
}

export function setWeekTaskDayStatus(taskId, day, status) {
  return apiRequest(`/week-tasks/${taskId}/day-status`, "Failed to set week task day status", {
    method: "PUT",
    body: { day, status },
  });
}

// Только статус: даты со страницы, которые могли устареть, не отправляем.
export function setWeekTaskStatus(taskId, status, weekStart) {
  return apiRequest(`/week-tasks/${taskId}/status`, "Failed to set week task status", {
    method: "PUT",
    body: { status, week_start: weekStart },
  });
}

// Отметка объёма из плана недели: сколько сделано в день `day` (абсолютное значение).
export async function logWeekTaskVolume(taskId, day, done) {
  const data = await apiRequest(`/week-tasks/${taskId}/volume`, "Failed to save progress", {
    method: "PUT",
    body: { day, done },
  });
  notifyDayTasksChanged(day);
  return data;
}

export function fetchOverdueTasks() {
  return apiRequest("/day-tasks/overdue", "Failed to fetch overdue tasks");
}

export async function dismissOverdueTask(taskId) {
  const data = await apiRequest(`/day-tasks/${taskId}/dismiss`, "Failed to dismiss task", {
    method: "DELETE",
  });
  // День мог измениться (задача скрыта) — уведомляем открытые представления.
  notifyDayTasksChanged();
  return data;
}

export async function rescheduleTask(taskId, newDate) {
  const data = await apiRequest(`/day-tasks/${taskId}/reschedule`, "Failed to reschedule task", {
    method: "POST",
    body: { new_date: newDate },
  });
  // Затрагивает и исходный, и целевой день — уведомляем открытые представления.
  notifyDayTasksChanged();
  return data;
}

export function fetchDayNote(day) {
  return apiRequest(`/day-notes/${day}`, "Failed to fetch day note");
}

export function saveDayNote(day, text) {
  return apiRequest(`/day-notes/${day}`, "Failed to save day note", {
    method: "PUT",
    body: { text },
  });
}
