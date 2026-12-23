import { parseLocalDate } from "../../../utils/dates";

export function categoriesArrayToMap(items) {
  const result = {};
  for (const item of items) {
    result[item.key] = {
      id: item.id,
      title: item.title,
      color: item.color,
      icon: item.icon || "tag",
    };
  }
  return result;
}

export function getDefaultCategoryKey(categories) {
  if (categories.home) return "home";
  return Object.keys(categories)[0] || "";
}

// Дни повтора по порядку (0 — понедельник), без повторов.
export function getRepeatDays(task) {
  return [...new Set((task.repeat_days || []).map(Number))]
    .filter((day) => !Number.isNaN(day))
    .sort((a, b) => a - b);
}

export function isTaskOverdue(task) {
  if (Number(task.status) === 1) return false;
  if ((task.task_type || "").trim() === "recurring") return false;
  if (!task.end_date) return false;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return parseLocalDate(task.end_date) < today;
}

// «Выполнено» для строки недельного плана. Обычная задача — по своему статусу.
// Recurring — когда закрыты все её дни этой недели (day_status): status=1 у
// самой recurring-задачи означает «повтор остановлен», а не «неделя выполнена».
export function isWeekTaskDone(task, weekDays) {
  if (Number(task.status) === 1) return true;
  if ((task.task_type || "").trim() !== "recurring") return false;

  const dayStatus = task.day_status || {};
  // Дни вне диапазона задачи в day_status не попадают — считаем только те,
  // по которым реально созданы дневные задачи.
  const trackedDays = getRepeatDays(task)
    .map((i) => weekDays[i]?.str)
    .filter((str) => str && str in dayStatus);

  return (
    trackedDays.length > 0 && trackedDays.every((str) => dayStatus[str] === 1)
  );
}

// PATCH /week-tasks не возвращает day_status — подхватываем его из прежнего
// состояния, иначе выполненные дни recurring-задачи «гаснут» до перезагрузки.
// Объём повторяющейся задачи сервер считает по неделе её start_date, а не по
// открытой неделе, — поэтому прогресс тоже берём из прежнего состояния.
export function mergeSavedWeekTask(prevTask, saved) {
  if (!saved || !prevTask) return saved;
  const merged = { ...saved };
  if (!saved.day_status || Object.keys(saved.day_status).length === 0) {
    merged.day_status = prevTask.day_status || {};
  }
  if ((saved.task_type || "") === "recurring") {
    merged.day_volume = prevTask.day_volume || {};
    merged.volume_done = prevTask.volume_done || 0;
  }
  return merged;
}

// Выполненные вниз, важные вверх, затем категория и сохранённый порядок.
export function sortWeekTasks(tasks, categories, weekDays) {
  const categoryTitle = (task) =>
    (categories[task.category]?.title || task.category || "яяя").toLowerCase();

  return [...tasks].sort((a, b) => {
    const aDone = isWeekTaskDone(a, weekDays);
    const bDone = isWeekTaskDone(b, weekDays);
    if (aDone !== bDone) return aDone ? 1 : -1;

    if (!!a.important !== !!b.important) return a.important ? -1 : 1;

    const aTitle = categoryTitle(a);
    const bTitle = categoryTitle(b);
    if (aTitle !== bTitle) return aTitle.localeCompare(bTitle, "ru");

    const aOrder = a.order_index ?? 0;
    const bOrder = b.order_index ?? 0;
    if (aOrder !== bOrder) return aOrder - bOrder;

    return (a.id ?? 0) - (b.id ?? 0);
  });
}

function rowGroupKey(task, weekDays) {
  return [isWeekTaskDone(task, weekDays), !!task.important, task.category || ""].join("|");
}

// Новый order_index по id, если перетащить строку на место другой, или null.
// Порядок меняется только внутри группы из sortWeekTasks — между группами
// строка всё равно вернулась бы на место.
export function orderAfterDrag(sortedTasks, dragId, overId, weekDays) {
  const ordered = [...sortedTasks];
  const fromIndex = ordered.findIndex((task) => task.id === dragId);
  const toIndex = ordered.findIndex((task) => task.id === overId);
  if (fromIndex === -1 || toIndex === -1) return null;
  if (rowGroupKey(ordered[fromIndex], weekDays) !== rowGroupKey(ordered[toIndex], weekDays)) return null;

  const [moved] = ordered.splice(fromIndex, 1);
  ordered.splice(toIndex, 0, moved);
  return new Map(ordered.map((task, index) => [task.id, index]));
}

export function hasVolumeGoal(task) {
  return !!task.volume_value && (task.task_type === "volume" || task.task_type === "recurring");
}

// Дни этой недели, в которые можно отметить объём задачи.
export function volumeDayIndexes(task, weekDays) {
  const repeatDays = task.task_type === "recurring" ? getRepeatDays(task) : [];
  return weekDays
    .map(({ str }, index) => ({ str, index }))
    .filter(({ str, index }) =>
      str >= task.start_date && str <= task.end_date &&
      (repeatDays.length === 0 || repeatDays.includes(index)))
    .map(({ index }) => index);
}
