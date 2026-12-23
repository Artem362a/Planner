import {
  addMinutesToTime,
  clockAndDayOffsetToMinutes,
  timeStringToMinutes,
} from "../../../utils/time";

export const DAY_MINUTES = 24 * 60;
// План начинается в свой день, но может закончиться на следующий.
export const PLAN_LIMIT_MINUTES = 2 * DAY_MINUTES;

export function minutesToDurationString(minutes) {
  if (minutes == null || Number.isNaN(Number(minutes))) return "";
  const total = Math.max(0, Number(minutes));
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function durationStringToMinutes(value) {
  if (!value || !value.trim()) return null;

  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59) return null;

  return hours * 60 + minutes;
}

export function fixedStartMinutes(task) {
  return clockAndDayOffsetToMinutes(task.start_time, task.start_day_offset);
}

export function totalDuration(tasks) {
  return tasks.reduce((sum, task) => sum + (task.duration_min || 0), 0);
}

/** Задачи идут подряд от начала дня; фиксированное время переставляет отсчёт. */
export function withPlanTimes(tasks, dayStartTime) {
  let offset = 0;
  // Максимальный конец среди всех предыдущих задач — по нему ловим наложения,
  // когда задача с фиксированным временем стартует раньше, чем что-то уже идёт.
  let maxPrevEndMin = null;
  const dayStartMinutes = timeStringToMinutes(dayStartTime);

  return tasks.map((task) => {
    const duration = task.duration_min || 0;
    if (task.start_time) offset = fixedStartMinutes(task) - dayStartMinutes;

    const start = addMinutesToTime(dayStartTime, offset);
    const timelineStart = dayStartMinutes + offset;
    const timelineEnd = timelineStart + duration;

    // Конфликт: фиксированная задача начинается раньше, чем закончилась
    // предыдущая (например, после смены начала дня якорь «уехал» внутрь
    // соседней задачи). Время не трогаем — только помечаем.
    const hasTimeConflict =
      !!task.start_time && maxPrevEndMin !== null && timelineStart < maxPrevEndMin;

    offset += duration;
    maxPrevEndMin = maxPrevEndMin === null ? timelineEnd : Math.max(maxPrevEndMin, timelineEnd);
    return {
      ...task,
      computed_start_time: start,
      computed_end_time: addMinutesToTime(start, duration),
      timeline_start_min: timelineStart,
      timeline_end_min: timelineEnd,
      has_time_conflict: hasTimeConflict,
    };
  });
}

/** Конец самой поздней из задач withPlanTimes. */
export function getPlanEnd(plannedTasks, dayStartTime) {
  const dayStartMinutes = timeStringToMinutes(dayStartTime);
  return plannedTasks.reduce(
    (max, task) => Math.max(max, task.timeline_end_min || dayStartMinutes),
    dayStartMinutes
  );
}

/** Порядок по времени начала; при равном — сначала фиксированные, затем как было. */
export function sortTasksByTime(tasks, dayStartTime) {
  let offset = 0;
  const dayStartMinutes = timeStringToMinutes(dayStartTime);

  return tasks
    .map((task, index) => {
      if (task.start_time) offset = fixedStartMinutes(task) - dayStartMinutes;
      const startMin = dayStartMinutes + offset;
      offset += task.duration_min || 0;
      return { task, startMin, index };
    })
    .sort((a, b) => {
      if (a.startMin !== b.startMin) return a.startMin - b.startMin;
      const aFixed = a.task.start_time ? 0 : 1;
      const bFixed = b.task.start_time ? 0 : 1;
      if (aFixed !== bFixed) return aFixed - bFixed;
      return a.index - b.index;
    })
    .map(({ task }) => task);
}

export function hasSameOrder(tasks, otherTasks) {
  return tasks.every((task, index) => task.id === otherTasks[index].id);
}
