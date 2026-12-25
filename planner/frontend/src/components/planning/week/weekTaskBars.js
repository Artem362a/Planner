import { getRepeatDaysInDates } from "./weekTasks";

const clampShare = (value) => Math.max(0, Math.min(1, value));

// Доля сделанного для полоски и подсказка к ней; null — показывать нечего,
// у задачи нет ни объёма, ни подзадач.
export function getTaskProgress(task) {
  if (task.task_type === "volume" && task.volume_value) {
    const done = Number(task.volume_done) || 0;
    const unit = task.volume_unit ? ` ${task.volume_unit}` : "";
    return {
      share: clampShare(done / task.volume_value),
      title: `Сделано ${done} из ${task.volume_value}${unit}`,
    };
  }

  const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
  if (subtasks.length === 0) return null;
  const done = subtasks.filter((subtask) => !!subtask.done).length;
  return {
    share: done / subtasks.length,
    title: `Выполнено ${done} из ${subtasks.length} подзадач`,
  };
}

// status=1 у самой недельной задачи для recurring означает «остановлена»
// (архивирована, больше не генерирует дни) — красим как выполненную целиком.
function isRepeatDayDone(task, dateStr) {
  return Number(task.status) === 1 || task.day_status?.[dateStr] === 1;
}

// Каждый день recurring-задачи выполняется независимо (см. task_progress.py), поэтому
// красим сегменты по факту конкретного дня (task.day_status). Соседние дни
// объединяем в один бар, только если у них совпадает статус. День, который
// тянут (movingDay), стоит отдельно.
export function getRepeatSegments(task, weekDays, movingDay = null) {
  const segments = [];
  let current = null;

  for (const dayIndex of getRepeatDaysInDates(task, weekDays)) {
    const done = isRepeatDayDone(task, weekDays[dayIndex]?.str);

    const joins = current && current.end === dayIndex - 1 && current.done === done &&
      dayIndex !== movingDay && current.start !== movingDay;

    if (joins) {
      current.end = dayIndex;
    } else {
      current = { start: dayIndex, end: dayIndex, done };
      segments.push(current);
    }
  }
  return segments;
}

// С объёмом каждый день повтора — отдельная клетка, закрашенная на долю
// недельной цели, которую он внёс (цель 5, три дня → «норма» дня = 5/3).
export function getRepeatDayVolumes(task, weekDays) {
  const repeatDays = getRepeatDaysInDates(task, weekDays);
  const dayStatus = task.day_status || {};
  const tracked = repeatDays.filter((dayIndex) => {
    const str = weekDays[dayIndex]?.str;
    return str && (Object.keys(dayStatus).length === 0 || str in dayStatus);
  });
  const dayGoal = task.volume_value / Math.max(1, tracked.length || repeatDays.length);

  return repeatDays.map((dayIndex) => {
    const str = weekDays[dayIndex]?.str;
    const amount = Number(task.day_volume?.[str]) || 0;
    const share = isRepeatDayDone(task, str) && amount === 0 ? 1 : clampShare(amount / dayGoal);
    return { dayIndex, amount, share };
  });
}
