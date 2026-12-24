import {
  addMinutesToTime,
  clockAndDayOffsetToMinutes,
  splitExtendedMinutes,
  splitExtendedTime,
  timeStringToMinutes,
} from "../../../../utils/time";
import {
  DAY_MINUTES,
  PLAN_LIMIT_MINUTES,
  durationStringToMinutes,
  fixedStartMinutes,
  minutesToDurationString,
} from "../planTimes";

export const defaultCategory = (categories) =>
  categories.home ? "home" : Object.keys(categories)[0] || "";

export function createEmptyForm(categories, remindLead) {
  return {
    title: "",
    duration: "",
    priority: "medium",
    category: defaultCategory(categories),
    subtasks: [],
    start_time: "",
    start_day_offset: 0,
    end_time: "",
    remind: false,
    remind_lead: remindLead,
  };
}

export function taskToForm(task, categories, defaultRemindLead) {
  const hasRange = !!task.start_time;
  const start = hasRange ? task.start_time.slice(0, 5) : "";
  const hasReminder = task.remind_lead_min != null;

  return {
    title: task.title || "",
    duration: hasRange ? "" : minutesToDurationString(task.duration_min),
    priority: task.priority || "medium",
    category: task.category || defaultCategory(categories),
    subtasks: task.subtasks || [],
    start_time: start,
    start_day_offset: Number(task.start_day_offset) || 0,
    end_time:
      hasRange && task.duration_min
        ? splitExtendedTime(addMinutesToTime(start, task.duration_min)).clock
        : "",
    remind: hasReminder,
    remind_lead: hasReminder ? task.remind_lead_min : defaultRemindLead,
  };
}

/** Конец не позже начала означает следующий день. */
function getRange(form) {
  const start = clockAndDayOffsetToMinutes(form.start_time, form.start_day_offset);
  let end =
    (Number(form.start_day_offset) || 0) * DAY_MINUTES + timeStringToMinutes(form.end_time);
  if (end <= start) end += DAY_MINUTES;
  return { start, end };
}

/** Время задачи для запроса или { error } — что исправить в форме. */
export function readFormTime(form, timeMode) {
  if (timeMode === "duration") {
    const durationMin = durationStringToMinutes(form.duration);
    if (form.duration && durationMin === null) {
      return { error: "Введите длительность в формате Ч:ММ, например 1:30" };
    }
    return { startTime: "", startDayOffset: 0, durationMin };
  }
  if (!form.start_time || !form.end_time) return { error: "Укажите время начала и конца" };
  const { start, end } = getRange(form);
  return {
    startTime: form.start_time,
    startDayOffset: Number(form.start_day_offset) || 0,
    durationMin: end - start,
  };
}

/**
 * Минута, с которой задача без своего времени идёт в плане: на прежнем месте,
 * перед insertBeforeId или в конце.
 */
export function getFloatingStart({ plannedTasks, dayStartTime, editingTaskId, insertBeforeId }) {
  const dayStart = timeStringToMinutes(dayStartTime);
  if (editingTaskId !== null) {
    return plannedTasks.find((task) => task.id === editingTaskId)?.timeline_start_min ?? dayStart;
  }
  if (insertBeforeId !== null) {
    const index = plannedTasks.findIndex((task) => task.id === insertBeforeId);
    return index <= 0 ? dayStart : plannedTasks[index - 1].timeline_end_min;
  }
  return plannedTasks.at(-1)?.timeline_end_min ?? dayStart;
}

/** Где окажется задача из формы; null, пока время введено не полностью. */
export function previewFormTime({ form, timeMode, nextDayTasks, ...position }) {
  let start;
  let end;

  if (timeMode === "range") {
    if (!form.start_time || !form.end_time) return null;
    ({ start, end } = getRange(form));
  } else {
    const duration = durationStringToMinutes(form.duration);
    if (duration === null) return null;
    start = getFloatingStart(position);
    end = start + duration;
  }

  return {
    start,
    end,
    crossesMidnight: start >= DAY_MINUTES || end > DAY_MINUTES,
    exceedsLimit: end > timeStringToMinutes(position.dayStartTime) + PLAN_LIMIT_MINUTES,
    nextDayConflicts: nextDayTasks.filter(
      (task) => start < task.timeline_end_min && task.timeline_start_min < end
    ),
  };
}

export function findOverlappingFixedTask(tasks, { start, durationMin, exceptId }) {
  const end = start + (durationMin || 0);
  return tasks.find((task) => {
    if (!task.start_time || task.id === exceptId) return false;
    const taskStart = fixedStartMinutes(task);
    const taskEnd = taskStart + (task.duration_min || 0);
    return start === taskStart || (start < taskEnd && taskStart < end);
  });
}

/** Сдвиг ближайшей фиксированной задачи, в которую упрётся вставка перед insertBeforeId. */
export function findShiftForInsert({ plannedTasks, dayStartTime, insertBeforeId, durationMin }) {
  const index = plannedTasks.findIndex((task) => task.id === insertBeforeId);
  if (index === -1) return null;
  const task = plannedTasks.slice(index).find((item) => item.start_time);
  if (!task) return null;

  const insertedEnd =
    getFloatingStart({ plannedTasks, dayStartTime, editingTaskId: null, insertBeforeId }) +
    durationMin;
  if (insertedEnd <= fixedStartMinutes(task)) return null;
  const { clock, dayOffset } = splitExtendedMinutes(insertedEnd);
  return { task, start: clock, dayOffset };
}
