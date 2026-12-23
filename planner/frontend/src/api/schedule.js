import { apiRequest } from "./client";

export function fetchScheduleSubscription() {
  return apiRequest("/schedule/subscription", "Не удалось загрузить настройки расписания");
}

export function saveScheduleSubscription(body) {
  return apiRequest("/schedule/subscription", "Не удалось подключить расписание", {
    method: "POST",
    body,
  });
}

export function syncScheduleNow() {
  return apiRequest("/schedule/sync", "Не удалось обновить расписание", { method: "POST" });
}

export async function disconnectSchedule(removeFutureTasks = false) {
  const params = new URLSearchParams({
    remove_future_tasks: String(removeFutureTasks),
  });
  return apiRequest(`/schedule/subscription?${params}`, "Не удалось отключить расписание", {
    method: "DELETE",
  });
}

export async function fetchScheduleWeek(weekStart, lessonType = "all") {
  const params = new URLSearchParams({
    week_start: weekStart,
    lesson_type: lessonType,
  });
  return apiRequest(`/schedule/week?${params}`, "Не удалось загрузить расписание на неделю");
}
