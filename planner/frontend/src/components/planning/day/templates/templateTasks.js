import { timeStringToMinutes } from "../../../../utils/time";
import { PLAN_LIMIT_MINUTES, getPlanEnd, totalDuration, withPlanTimes } from "../planTimes";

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
    placement: task.placement ?? null,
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
    ...(placementOf(task) && { placement: task.placement }),
  }));
}

/** Закреплённое место: "start", "end" или null. Задачу с точным временем ставит время. */
const placementOf = (task) => (task.start_time ? null : task.placement ?? null);

/** Конец плана с закреплёнными задачами: порядок тот же, что у бэкенда при применении. */
function getArrangedEnd(templateTasks, plannedTasks, dayStartTime) {
  const placed = (where) => templateTasks.filter((task) => placementOf(task) === where);
  const tasks = [...placed("start"), ...plannedTasks, ...placed(null)];
  // Закреплённые в конец встают за самой поздней задачей, даже если она не последняя по порядку.
  return getPlanEnd(withPlanTimes(tasks, dayStartTime), dayStartTime) + totalDuration(placed("end"));
}

/**
 * Конец плана (в минутах) после применения шаблона или { error }. План длиннее
 * 48 часов запрещает и бэкенд — говорим об этом сразу, без «Применить».
 */
export function projectTemplate(template, plannedTasks, dayStartTime) {
  const templateTasks = template.tasks || [];
  const templateDuration = totalDuration(templateTasks);
  if (totalDuration(plannedTasks) + templateDuration > PLAN_LIMIT_MINUTES) {
    return {
      error: "Суммарная длительность задач превышает 48 часов — шаблон не помещается в план.",
    };
  }
  const end = templateTasks.some(placementOf)
    ? getArrangedEnd(templateTasks, plannedTasks, dayStartTime)
    : getPlanEnd(plannedTasks, dayStartTime) + templateDuration;
  if (end > timeStringToMinutes(dayStartTime) + PLAN_LIMIT_MINUTES) {
    return { error: "План не может продолжаться более 48 часов от начала дня." };
  }
  return { end };
}
