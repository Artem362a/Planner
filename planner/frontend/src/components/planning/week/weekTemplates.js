import { addDays, formatLocalDate } from "../../../utils/dates";
import { weekDayOffset } from "./weekDates";

// Та же палитра, что у шаблонов дня (DayPlanFull).
export const TEMPLATE_COLORS = [
  "#9B7BE8", "#7C67D8", "#5A6FD1", "#6F8EDB", "#7EA7F2", "#4FA3E0",
  "#67C5D8", "#48B8B0", "#5FD6C0", "#3FAE8C", "#72C99F", "#63B85E",
  "#8BCB6F", "#A0B455", "#B9C86A", "#D5C65F", "#E5B84E", "#F0B36A",
  "#E68A4F", "#E99A6D", "#E06A5E", "#F1848E", "#C95576", "#E36F9E",
  "#D985C7", "#B064C9", "#B97AD6", "#A6A2D8", "#7E88A8", "#95A0BF",
];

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
