import { timeStringToMinutes } from "../../../../utils/time";
import { PLAN_LIMIT_MINUTES, getPlanEnd, totalDuration } from "../planTimes";

/** Строки шаблона как задачи дня. nextId выдаёт локальные id. */
export function templateToDayTasks(template, nextId) {
  return (template.tasks || []).map((task, index) => ({
    id: nextId(),
    title: task.title || "",
    start_time: task.start_time || null,
    start_day_offset: Number(task.start_day_offset) || 0,
    duration_min: task.duration_min ?? null,
    priority: task.priority || "medium",
    category: task.category ?? null,
    subtasks: Array.isArray(task.subtasks) ? task.subtasks : [],
    status: 0,
    order_index: index,
  }));
}

export function dayTasksToTemplate(tasks) {
  return tasks.map((task) => ({
    title: task.title || "",
    start_time: task.start_time ? task.start_time.slice(0, 5) : null,
    start_day_offset: Number(task.start_day_offset) || 0,
    duration_min: task.duration_min ?? null,
    priority: task.priority || "medium",
    category: task.category ?? null,
    subtasks: Array.isArray(task.subtasks) ? task.subtasks : [],
  }));
}

/**
 * Конец плана (в минутах) после применения шаблона или { error }. План длиннее
 * 48 часов запрещает и бэкенд — говорим об этом сразу, без «Применить».
 */
export function projectTemplate(template, plannedTasks, dayStartTime) {
  const templateDuration = totalDuration(template.tasks || []);
  if (totalDuration(plannedTasks) + templateDuration > PLAN_LIMIT_MINUTES) {
    return {
      error: "Суммарная длительность задач превышает 48 часов — шаблон не помещается в план.",
    };
  }
  const end = getPlanEnd(plannedTasks, dayStartTime) + templateDuration;
  if (end > timeStringToMinutes(dayStartTime) + PLAN_LIMIT_MINUTES) {
    return { error: "План не может продолжаться более 48 часов от начала дня." };
  }
  return { end };
}
