// Календарные даты плана: локальные, без часовых поясов, строкой YYYY-MM-DD.

export function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// Не new Date("ГГГГ-ММ-ДД"): это полночь UTC, западнее Гринвича — предыдущий день.
export function parseLocalDate(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function todayString() {
  return formatLocalDate(new Date());
}

export function addDays(date, count) {
  const result = new Date(date);
  result.setDate(result.getDate() + count);
  return result;
}

export function shiftDateString(dateStr, days) {
  return formatLocalDate(addDays(parseLocalDate(dateStr), days));
}

export function getMonday(date) {
  const day = date.getDay();
  const monday = addDays(date, (day === 0 ? -6 : 1) - day);
  monday.setHours(0, 0, 0, 0);
  return monday;
}

// Моменты времени с сервера: в UTC, показываем в часовом поясе браузера.

export function parseUtcDate(value) {
  if (!value) return null;
  const text = String(value).replace(/(\.\d{3})\d+/, "$1");
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatUtcDateTime(value) {
  const date = parseUtcDate(value);
  return date ? date.toLocaleString("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }) : "—";
}

export function formatPlanDate(value, options = {}) {
  const [year, month, day] = String(value).slice(0, 10).split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("ru-RU", {
    day: "numeric", month: "short", ...options,
  });
}
