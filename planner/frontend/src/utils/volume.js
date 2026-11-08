// Объёмные задачи недели: подсказки единиц и расчёт процента выполнения.
export const VOLUME_UNIT_SUGGESTIONS = ["стр.", "мин", "ч", "км", "раз", "задач", "глав", "слов"];

export function volumePercent(done, target) {
  if (!target) return 0;
  return Math.max(0, Math.min(100, Math.round(((Number(done) || 0) / target) * 100)));
}
