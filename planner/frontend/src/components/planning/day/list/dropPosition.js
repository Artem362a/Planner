/**
 * Куда встанет перетаскиваемая группа относительно строки под указателем:
 * "before", "after"; null — середина строки ещё не пройдена; undefined — на эту
 * строку бросить нельзя.
 */
export function getDropPosition({ tasks, movingIds, targetId, targetRect, pointerY }) {
  const movingIdSet = new Set(movingIds);
  const targetIndex = tasks.findIndex((task) => task.id === targetId);
  const movingIndexes = tasks.flatMap((task, index) => (movingIdSet.has(task.id) ? [index] : []));
  if (targetIndex === -1 || movingIdSet.has(targetId) || movingIndexes.length === 0) return undefined;

  const middle = targetRect.top + targetRect.height / 2;
  if (targetIndex < Math.min(...movingIndexes)) return pointerY > middle ? null : "before";
  if (targetIndex > Math.max(...movingIndexes)) return pointerY < middle ? null : "after";
  return pointerY < middle ? "before" : "after";
}
