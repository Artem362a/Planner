import { addDays, formatLocalDate, parseLocalDate } from "../../../utils/dates";

export const WEEK_DAY_LABELS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const MS_PER_DAY = 1000 * 60 * 60 * 24;

export function getWeekDays(weekStart) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(weekStart, index);
    return { date, str: formatLocalDate(date) };
  });
}

export function formatWeekLabel(weekStart) {
  return `${weekStart.toLocaleDateString("ru-RU")} – ${addDays(weekStart, 6).toLocaleDateString("ru-RU")}`;
}

// Номер дня от понедельника недели: 0–6 внутри неё, −1 — воскресенье перед ней,
// 7 — следующий понедельник. Округление — из-за перевода часов.
export function dayOffset(dateStr, weekStart) {
  return Math.round((parseLocalDate(dateStr).getTime() - weekStart.getTime()) / MS_PER_DAY);
}

// То же, но даты за пределами недели прижимаются к краю.
export function weekDayOffset(dateStr, weekStart) {
  return Math.max(0, Math.min(6, dayOffset(dateStr, weekStart)));
}
