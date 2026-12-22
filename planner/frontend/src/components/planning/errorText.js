/**
 * Причина ошибки для пользователя. Бэкенд объясняет отказ по-русски; сетевые
 * сбои («Failed to fetch») и запасные тексты api — английские, вместо них fallback.
 */
export function errorText(error, fallback) {
  const message = error?.message || "";
  return /[а-яё]/i.test(message) ? message : fallback;
}
