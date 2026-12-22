// Текст ошибки для показа пользователю. Сервер объясняет отказ по-русски;
// сетевые сбои и запасные тексты api на английском заменяем своим.
export function actionErrorText(error, fallback) {
  const message = error?.message || "";
  return /[а-яё]/i.test(message) ? message : fallback;
}
