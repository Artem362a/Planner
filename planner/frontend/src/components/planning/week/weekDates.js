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

// Номер дня недели (0–6) для даты; даты за её пределами прижимаются к краю.
export function weekDayOffset(dateStr, weekStart) {
  const days = Math.round((parseLocalDate(dateStr).getTime() - weekStart.getTime()) / MS_PER_DAY);
  return Math.max(0, Math.min(6, days));
}
