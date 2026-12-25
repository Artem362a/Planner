import { addDays, formatLocalDate } from "../../../utils/dates";
import { dayOffset, getWeekDays } from "./weekDates";
import { getRepeatSegments } from "./weekTaskBars";
import { getRepeatDays, getRepeatDaysInDates, isRecurring } from "./weekTasks";

// Дни считаем от понедельника недели на экране: −1 — воскресенье перед ней,
// 7 — понедельник после. Обе колонки появляются только на время перетаскивания.
export const PREVIOUS_SUNDAY = -1;
export const NEXT_MONDAY = 7;

// Правая колонка наполовину выступает за сетку, левая лежит на колонке названий.
export const SIDE_WIDTH = 34;
export const SIDE_OVERHANG = 10;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const isWithin = (day, { start, end }) => day >= start && day <= end;

export function taskRange(task, weekStart) {
  return { start: dayOffset(task.start_date, weekStart), end: dayOffset(task.end_date, weekStart) };
}

/** Видимая часть задачи и срезана ли она краем недели; null — задача вся вне недели. */
export function visibleRange({ start, end }) {
  if (end < 0 || start > 6) return null;
  return { start: Math.max(0, start), end: Math.min(6, end), cutLeft: start < 0, cutRight: end > 6 };
}

function dateAt(weekStart, day) {
  return formatLocalDate(addDays(weekStart, day));
}

/** Какой день недели под x (0–6). Без размеров (клик с клавиатуры) — null. */
export function columnAt(x, { left, width }) {
  return width > 0 ? clamp(Math.floor(((x - left) / width) * 7), 0, 6) : null;
}

/** Докручена ли сетка до понедельника и до воскресенья: за ними стоят боковые колонки. */
export function visibleEdges({ track, visibleLeft, visibleRight }) {
  return {
    atStart: track.left >= visibleLeft - 2,
    atEnd: track.left + track.width <= visibleRight + 2,
  };
}

/**
 * День под указателем или null, если там не дни.
 * track — вся полоса семи дней, visibleLeft/visibleRight — её видимая часть
 * (на телефоне сетка прокручивается под колонкой названий).
 * Рядом с днями — ближайший видимый, если сетке есть куда крутиться в ту сторону
 * или она только что туда крутилась (scrolled: −1 — влево, 1 — вправо).
 */
export function dayAt(x, area, withSides, scrolled = 0) {
  const { track, visibleLeft, visibleRight } = area;
  const { atStart, atEnd } = visibleEdges(area);
  if (withSides) {
    if (atStart && x >= visibleLeft - SIDE_WIDTH && x < visibleLeft) return PREVIOUS_SUNDAY;
    const sideRight = visibleRight + SIDE_OVERHANG;
    if (atEnd && x >= sideRight - SIDE_WIDTH && x <= sideRight) return NEXT_MONDAY;
  }
  if (x < visibleLeft) return !atStart || scrolled < 0 ? columnAt(visibleLeft, track) : null;
  if (x <= visibleRight) return columnAt(x, track);
  if (atEnd && scrolled <= 0) return null;
  // Дальше «пн» на экране ничего нет: палец у самого края показывает на неё.
  return atEnd && withSides ? NEXT_MONDAY : columnAt(visibleRight - 1, track);
}

// Соседние слитые дни повтора — одна полоска; с объёмом каждый день отдельно.
function repeatBarAt(task, day, weekStart) {
  if (task.volume_value) return { start: day, end: day };
  return getRepeatSegments(task, getWeekDays(weekStart)).find((bar) => isWithin(day, bar));
}

/**
 * Можно ли тянуть задачу за это место. grip — "bar", "start" или "end".
 * Сервер откажет в тех же случаях, но полоска не должна сдвигаться зря.
 */
export function canDrag(task, grip, day, weekStart) {
  if (Number(task.status) === 1) return false;
  if (!isRecurring(task)) return true;

  const range = taskRange(task, weekStart);
  const date = dateAt(weekStart, day);
  return range.start >= 0 && range.end <= 6 && isWithin(day, range) &&
    getRepeatDays(task).includes(day) &&
    task.day_status?.[date] !== 1 &&
    (grip !== "bar" || task.day_volume?.[date] == null); // сделанное относится к своему дню
}

function movedRange(range, { grip, from, day }, insideWeek) {
  if (grip === "start") return { start: Math.min(day, range.end), end: range.end };
  if (grip === "end") return { start: range.start, end: Math.max(day, range.start) };
  const delta = insideWeek ? clamp(day - from, -range.start, 6 - range.end) : day - from;
  return { start: range.start + delta, end: range.end + delta };
}

function repeatDayMove(task, { from, day: to }, weekStart) {
  const taken = getRepeatDays(task).includes(to) || dateAt(weekStart, to) in (task.day_status || {});
  return to < 0 || to > 6 || taken ? null : { type: "day", from, to };
}

// Дни, которые у задачи уже есть, полоска проходит насквозь, а день с отметкой
// или объёмом не теряет, даже если край увели за него.
function repeatStretch(task, drag, weekStart) {
  const weekDays = getWeekDays(weekStart);
  const bar = repeatBarAt(task, drag.from, weekStart);
  const next = movedRange(bar, drag);
  const shown = getRepeatDaysInDates(task, weekDays);
  const days = weekDays.map(({ str }, day) => ({ str, day }));

  const add = days.filter(({ day }) => isWithin(day, next) && !shown.includes(day));
  const remove = days.filter(({ str, day }) => isWithin(day, bar) && !isWithin(day, next) &&
    task.day_status?.[str] !== 1 && task.day_volume?.[str] == null);
  if (add.length === 0 && remove.length === 0) return null;
  return { type: "repeat", add: add.map(({ day }) => day), remove: remove.map(({ day }) => day) };
}

/**
 * Что даст перетаскивание { grip, from, day }: новые даты обычной задачи, перенос
 * дня повторяющейся или, если тянули за край, её новые и убранные дни;
 * null — ничего не изменится.
 * insideWeek — шаблон: его дни не выходят за пн–вс.
 */
export function dragChange(task, drag, weekStart, { insideWeek = false } = {}) {
  if (drag.day === null || !canDrag(task, drag.grip, drag.from, weekStart)) return null;
  if (isRecurring(task)) {
    return drag.grip === "bar" ? repeatDayMove(task, drag, weekStart) : repeatStretch(task, drag, weekStart);
  }

  const range = taskRange(task, weekStart);
  const { start, end } = movedRange(range, drag, insideWeek);
  if (start === range.start && end === range.end) return null;
  return { type: "dates", start_date: dateAt(weekStart, start), end_date: dateAt(weekStart, end) };
}

function changeRepeatDays(task, { add, remove }, weekStart) {
  const { start, end } = taskRange(task, weekStart);
  // Дни повтора вне дат задачи не действовали — расширение дат не должно их включить.
  const active = getRepeatDaysInDates(task, getWeekDays(weekStart));
  const dayStatus = { ...task.day_status };
  remove.forEach((day) => delete dayStatus[dateAt(weekStart, day)]);
  add.forEach((day) => { dayStatus[dateAt(weekStart, day)] ??= 0; });
  return {
    ...task,
    repeat_days: [...new Set([...active, ...add])].filter((day) => !remove.includes(day)).sort((a, b) => a - b),
    start_date: dateAt(weekStart, Math.min(start, ...add)),
    end_date: dateAt(weekStart, Math.max(end, ...add)),
    day_status: dayStatus,
  };
}

/** Задача после dragChange. Повторное применение ничего не меняет. */
export function applyDragChange(task, change, weekStart) {
  if (change.type === "day") return changeRepeatDays(task, { add: [change.to], remove: [change.from] }, weekStart);
  if (change.type === "repeat") return changeRepeatDays(task, change, weekStart);
  return { ...task, start_date: change.start_date, end_date: change.end_date };
}

/**
 * Какую полоску задачи сейчас тянут: ту, где day. isAlone — день переносят
 * отдельно от соседних. У растянутой на месте остаётся противоположный край.
 */
export function movingPart(task, { grip, from }, change, weekStart) {
  if (grip === "bar" || !isRecurring(task)) return { day: change?.to ?? from, isAlone: true };
  const bar = repeatBarAt(task, from, weekStart);
  return { day: (grip === "start" ? bar?.end : bar?.start) ?? from, isAlone: false };
}
