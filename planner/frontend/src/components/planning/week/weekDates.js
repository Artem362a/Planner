// Даты недельного плана: локальные, без часовых поясов, строкой YYYY-MM-DD.

export const WEEK_DAY_LABELS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const MS_PER_DAY = 1000 * 60 * 60 * 24;

export function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseLocalDate(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function addDays(date, count) {
  const result = new Date(date);
  result.setDate(result.getDate() + count);
  return result;
}

export function getMonday(date) {
  const day = date.getDay();
  const monday = addDays(date, (day === 0 ? -6 : 1) - day);
  monday.setHours(0, 0, 0, 0);
  return monday;
}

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
