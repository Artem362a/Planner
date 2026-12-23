import { timeStringToMinutes } from "../../../../utils/time";
import { calendarDayDiff } from "../dayDates";
import { DAY_MINUTES, getPlanEnd } from "../planTimes";

const HOUR_HEIGHT = 88;
const PX_PER_MINUTE = HOUR_HEIGHT / 60;
const MIN_TASK_HEIGHT = 48;
const ATTACHED_ROW_HEIGHT = 24;
const SMALL_TASK_MINUTES = 20;
// Столько мелких задач подряд становятся отдельным блоком, а не строками у соседа.
const STANDALONE_GROUP_SIZE = 3;
const MAX_ATTACH_GAP_MINUTES = 30;
const GROUP_BASE_HEIGHT = 60;
const GROUP_ROW_HEIGHT = 30;
const GROUP_LIST_PADDING = 34;
const GROUP_LIST_MAX_HEIGHT = 260;

export function getTimelineHours(plannedTasks, dayStartTime) {
  const dayStartMinutes = timeStringToMinutes(dayStartTime);
  // Start hour labels at the first full hour at or after dayStart — no empty pre-day space
  const start = Math.ceil(dayStartMinutes / 60) * 60;
  const end = Math.max(23 * 60, Math.ceil(getPlanEnd(plannedTasks, dayStartTime) / 60) * 60);
  const hours = [];
  for (let minute = start; minute <= end; minute += 60) hours.push(minute);
  return hours;
}

export function getDayBoundaries(startMinute, endMinute) {
  const boundaries = [];
  const first = Math.ceil((startMinute + 1) / DAY_MINUTES) * DAY_MINUTES;
  for (let minute = first; minute <= endMinute; minute += DAY_MINUTES) {
    boundaries.push({ minute, dayOffset: Math.floor(minute / DAY_MINUTES) });
  }
  return boundaries;
}

const isSmallTask = (task) => (task.duration_min || 0) <= SMALL_TASK_MINUTES;

/** Делит план на отрезки: одна большая задача или все мелкие задачи подряд. */
function splitBySize(plannedTasks) {
  const segments = [];
  for (const task of plannedTasks) {
    const isSmall = isSmallTask(task);
    const last = segments.at(-1);
    if (isSmall && last?.isSmall) last.tasks.push(task);
    else segments.push({ isSmall, tasks: [task] });
  }
  return segments;
}

const getGroupId = (tasks) => `small-${tasks[0].id}-${tasks.at(-1).id}`;

function getGroupHeight(tasks, expandedGroupId) {
  if (expandedGroupId !== getGroupId(tasks)) return GROUP_BASE_HEIGHT;
  return (
    GROUP_BASE_HEIGHT +
    Math.min(GROUP_LIST_MAX_HEIGHT, GROUP_LIST_PADDING + tasks.length * GROUP_ROW_HEIGHT)
  );
}

/**
 * Шкала растянута там, где блок выше своей длительности: точки связывают минуты
 * плана с координатой, между точками — линейно.
 */
export function buildTimelineScale(plannedTasks, { startMinute, endMinute, expandedGroupId }) {
  const points = [{ minute: startMinute, y: 0 }];
  let currentMinute = startMinute;
  let currentY = 0;

  const moveTo = (minute, height) => {
    currentY += height;
    currentMinute = minute;
    const last = points.at(-1);
    if (last.minute === minute) last.y = Math.max(last.y, currentY);
    else points.push({ minute, y: currentY });
  };
  const skipTo = (minute) => {
    if (minute > currentMinute) moveTo(minute, (minute - currentMinute) * PX_PER_MINUTE);
  };

  for (const { isSmall, tasks } of splitBySize(plannedTasks)) {
    if (isSmall && tasks.length >= STANDALONE_GROUP_SIZE) {
      const start = tasks[0].timeline_start_min;
      skipTo(start);
      moveTo(
        Math.max(tasks.at(-1).timeline_end_min, start + 1),
        getGroupHeight(tasks, expandedGroupId)
      );
      continue;
    }
    for (const task of tasks) {
      const start = task.timeline_start_min;
      const end = Math.max(task.timeline_end_min, start + 1);
      skipTo(start);
      moveTo(end, Math.max((end - start) * PX_PER_MINUTE, MIN_TASK_HEIGHT));
    }
  }
  skipTo(endMinute);

  return { points, height: Math.max(HOUR_HEIGHT, currentY) };
}

export function minuteToY({ points }, minute) {
  if (minute <= points[0].minute) return points[0].y;

  for (let index = 1; index < points.length; index += 1) {
    const prev = points[index - 1];
    const next = points[index];

    if (minute <= next.minute) {
      const duration = Math.max(1, next.minute - prev.minute);
      const progress = (minute - prev.minute) / duration;
      return prev.y + (next.y - prev.y) * progress;
    }
  }

  return points.at(-1).y;
}

function makeSmallGroup(tasks) {
  const first = tasks[0];
  const last = tasks.at(-1);
  return {
    type: "attached-group",
    id: getGroupId(tasks),
    tasks,
    title: "Небольшие задачи",
    computed_start_time: first.computed_start_time,
    computed_end_time: last.computed_end_time,
    timeline_start_min: first.timeline_start_min,
    timeline_end_min: last.timeline_end_min,
  };
}

/**
 * Блоки таймлайна: задача (с мелкими соседями в before/after) или группа мелких
 * задач. Пара мелких задач уходит к следующей большой, если та близко, иначе к
 * предыдущей.
 */
export function buildTimelineItems(plannedTasks, scale, expandedGroupId) {
  const items = [];
  const segments = splitBySize(plannedTasks);
  let before = [];

  const measure = ({ task, before: above, after: below }) => {
    const parts = [task, ...above, ...below];
    const top = minuteToY(scale, Math.min(...parts.map((part) => part.timeline_start_min)));
    const bottom = minuteToY(scale, Math.max(...parts.map((part) => part.timeline_end_min)));
    return {
      top,
      height: Math.max(
        bottom - top,
        MIN_TASK_HEIGHT + (above.length + below.length) * ATTACHED_ROW_HEIGHT
      ),
    };
  };
  const pushTask = (task) => {
    const item = { type: "task", task, before, after: [] };
    items.push(Object.assign(item, measure(item)));
    before = [];
  };

  segments.forEach(({ isSmall, tasks }, index) => {
    if (!isSmall) {
      pushTask(tasks[0]);
      return;
    }

    const small = tasks.length === 1 ? tasks[0] : makeSmallGroup(tasks);
    if (tasks.length < STANDALONE_GROUP_SIZE) {
      const nextTask = segments[index + 1]?.tasks[0];
      if (nextTask && nextTask.timeline_start_min - small.timeline_end_min <= MAX_ATTACH_GAP_MINUTES) {
        before = [small];
        return;
      }
      const previous = items.at(-1);
      if (previous?.type === "task") {
        previous.after.push(small);
        previous.height = measure(previous).height;
        return;
      }
      if (tasks.length === 1) {
        pushTask(small);
        return;
      }
    }
    items.push({
      type: "group",
      id: small.id,
      tasks,
      top: minuteToY(scale, small.timeline_start_min),
      height: getGroupHeight(tasks, expandedGroupId),
      startTime: small.computed_start_time,
      endTime: small.computed_end_time,
    });
  });

  return items;
}

/** Линия «сейчас»: только если текущее время попадает в показанный отрезок плана. */
export function getNowMarker(now, planDate, scale, { startMinute, endMinute }) {
  const minute =
    calendarDayDiff(planDate, now) * DAY_MINUTES + now.getHours() * 60 + now.getMinutes();
  if (minute < startMinute || minute > endMinute) return null;

  return {
    top: Math.min(scale.height, Math.max(0, minuteToY(scale, minute))),
    label: now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
  };
}
