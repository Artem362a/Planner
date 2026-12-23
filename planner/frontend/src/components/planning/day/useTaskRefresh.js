import { useEffect } from "react";
import { useGlobalEvent } from "./useGlobalEvent";

/**
 * Подтягивает задачи, изменённые в другом месте. Пока открыт редактор, идёт
 * перетаскивание или удаление, день не перезагружаем, но запоминаем, что
 * пропустили обновление, и догоняем его после.
 */
export function useTaskRefresh({
  isOnHold,
  isTemplateMode,
  viewRef,
  deletingViewRef,
  missedRefreshRef,
  loadTasks,
}) {
  useEffect(() => {
    if (!isOnHold && missedRefreshRef.current) loadTasks();
  }, [isOnHold, missedRefreshRef, loadTasks]);

  const refreshTasks = () => {
    if (isTemplateMode) return;
    if (isOnHold || deletingViewRef.current === viewRef.current) missedRefreshRef.current = true;
    else loadTasks();
  };

  // Вернулись на вкладку: задачи могли добавиться, например, через Telegram-бота.
  useGlobalEvent(document, "visibilitychange", () => {
    if (document.visibilityState === "visible") refreshTasks();
  });
  // Модалка «Незакрытые» перенесла или скрыла задачи.
  useGlobalEvent(window, "day-tasks-changed", refreshTasks);
}
