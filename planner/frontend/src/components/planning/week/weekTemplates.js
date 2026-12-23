import { addDays, formatLocalDate } from "../../../utils/dates";
import { weekDayOffset } from "./weekDates";

// Шаблон хранит дни номерами 0–6, а не датами.
export function weekTaskToTemplateTask(task, weekStart) {
  return {
    name: task.name,
    category: task.category,
    important: !!task.important,
    status: Number(task.status ?? 0),
    task_type: task.task_type || "normal",
    repeat_days: Array.isArray(task.repeat_days) ? task.repeat_days : [],
    volume_value: task.volume_value ?? null,
    volume_unit: task.volume_unit ?? null,
    start_offset: weekDayOffset(task.start_date, weekStart),
    end_offset: weekDayOffset(task.end_date, weekStart),
    subtasks: task.subtasks || [],
  };
}

export function templateTaskToWeekTask(templateTask, weekStart, { id, orderIndex }) {
  const startOffset = Number(templateTask.start_offset) || 0;
  let endOffset = Number(templateTask.end_offset);
  if (Number.isNaN(endOffset) || endOffset < startOffset) endOffset = startOffset;
  return {
    id,
    name: templateTask.name || "",
    category: templateTask.category ?? null,
    important: !!templateTask.important,
    status: 0,
    task_type: templateTask.task_type || "normal",
    repeat_days: Array.isArray(templateTask.repeat_days) ? templateTask.repeat_days : [],
    volume_value: templateTask.volume_value ?? null,
    volume_unit: templateTask.volume_unit ?? null,
    subtasks: Array.isArray(templateTask.subtasks) ? templateTask.subtasks : [],
    start_date: formatLocalDate(addDays(weekStart, startOffset)),
    end_date: formatLocalDate(addDays(weekStart, endOffset)),
    order_index: orderIndex,
  };
}
