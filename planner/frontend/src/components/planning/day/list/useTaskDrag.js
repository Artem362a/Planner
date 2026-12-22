import { useRef, useState } from "react";
import { moveTaskGroup } from "../../../../utils/dayTaskDrag";
import { hasSameOrder, sortTasksByTime } from "../planTimes";
import { getDropPosition } from "./dropPosition";

const SWAP_DELAY_MS = 80;
const TOUCH_DRAG_THRESHOLD_PX = 8;

/** Перетаскивание строк списка мышью и пальцем: новый порядок или удаление в корзину. */
export function useTaskDrag({
  dayTasks,
  dayStartTime,
  selection,
  hover,
  viewRef,
  watchView,
  onError,
}) {
  const { tasks, setTasks, loadTasks, missedRefreshRef, deleteTask, reorderTasks } = dayTasks;
  const [dragIndex, setDragIndex] = useState(null);
  const [draggedTaskIds, setDraggedTaskIds] = useState([]);
  const [isTrashActive, setIsTrashActive] = useState(false);
  // Обработчики событий читают ref: между событиями рендера может не быть.
  const dragIndexRef = useRef(null);
  const draggedTaskIdRef = useRef(null);
  const draggedTaskIdsRef = useRef([]);
  const orderRef = useRef(null);
  const trashActiveRef = useRef(false);
  const droppedOnTrashRef = useRef(false);
  const swapTimerRef = useRef(null);
  const swapTargetRef = useRef(null);
  const touchStartRef = useRef(null); // { x, y, taskId }
  // День или шаблон (viewRef), из которого сейчас удаляются задачи.
  const deletingViewRef = useRef(null);

  const activateTrash = (active) => {
    trashActiveRef.current = active;
    setIsTrashActive(active);
  };

  const beginDrag = (taskId) => {
    const currentTasks = orderRef.current || tasks;
    const index = currentTasks.findIndex((task) => task.id === taskId);
    const isSelected = selection.has(taskId);
    const taskIds = isSelected
      ? currentTasks.filter((task) => selection.has(task.id)).map((task) => task.id)
      : [taskId];

    if (!isSelected) selection.clear();

    draggedTaskIdRef.current = taskId;
    draggedTaskIdsRef.current = taskIds;
    orderRef.current = currentTasks;
    droppedOnTrashRef.current = false;
    dragIndexRef.current = index;
    activateTrash(false);
    setDraggedTaskIds(taskIds);
    setDragIndex(index);
    onError("");
    hover.hide();
    return { index, taskIds };
  };

  const cancelSwap = () => {
    if (swapTimerRef.current !== null) {
      clearTimeout(swapTimerRef.current);
      swapTimerRef.current = null;
    }
    swapTargetRef.current = null;
    hover.hide();
  };

  const scheduleSwap = (targetId, position) => {
    const target = `${targetId}:${position}`;
    if (swapTargetRef.current === target) return;

    cancelSwap();
    swapTargetRef.current = target;
    hover.show(targetId);
    swapTimerRef.current = setTimeout(() => {
      swapTimerRef.current = null;
      swapTargetRef.current = null;
      const movingIds = draggedTaskIdsRef.current;
      const draggedTaskId = draggedTaskIdRef.current;
      if (!draggedTaskId || movingIds.includes(targetId)) return;

      setTasks((prev) => {
        const next = moveTaskGroup(prev, movingIds, targetId, position);
        orderRef.current = next;
        const nextIndex = next.findIndex((task) => task.id === draggedTaskId);
        dragIndexRef.current = nextIndex;
        setDragIndex(nextIndex);
        return next;
      });

      hover.hide();
    }, SWAP_DELAY_MS);
  };

  const getPositionAt = (targetId, element, pointerY) =>
    getDropPosition({
      tasks: orderRef.current || tasks,
      movingIds: draggedTaskIdsRef.current,
      targetId,
      targetRect: element.getBoundingClientRect(),
      pointerY,
    });

  const resetDrag = () => {
    cancelSwap();
    dragIndexRef.current = null;
    draggedTaskIdRef.current = null;
    draggedTaskIdsRef.current = [];
    orderRef.current = null;
    activateTrash(false);
    setDragIndex(null);
    setDraggedTaskIds([]);
  };

  const finishDrag = async () => {
    const wasDroppedOnTrash = droppedOnTrashRef.current;
    const finalTasks = orderRef.current || tasks;
    const draggedCount = draggedTaskIdsRef.current.length;
    const isSameView = watchView();
    resetDrag();

    if (wasDroppedOnTrash) {
      droppedOnTrashRef.current = false;
      return;
    }

    try {
      // Одиночный drag сохраняет прежнее поведение с временными якорями.
      // Группа остаётся цельным блоком: это важнее автоматической пересортировки.
      const hasFixed = draggedCount === 1 && finalTasks.some((task) => task.start_time);
      const ordered = hasFixed ? sortTasksByTime(finalTasks, dayStartTime) : finalTasks;
      await reorderTasks(ordered.map((task) => task.id));
      if (!hasSameOrder(ordered, finalTasks) && isSameView()) {
        setTasks(ordered.map((task, index) => ({ ...task, order_index: index })));
      }
    } catch (err) {
      console.error(err);
      if (!isSameView()) return;
      onError("Не удалось сохранить новый порядок задач.");
      loadTasks();
    }
  };

  const deleteDraggedTasks = async () => {
    if (deletingViewRef.current) return;
    const taskIds = draggedTaskIdsRef.current;
    if (taskIds.length === 0) return;

    const previousTasks = orderRef.current || tasks;
    const isSameView = watchView();
    droppedOnTrashRef.current = true;
    resetDrag();
    setTasks(previousTasks.filter((task) => !taskIds.includes(task.id)));
    selection.deselect(taskIds);
    deletingViewRef.current = viewRef.current;

    try {
      const results = await Promise.allSettled(taskIds.map((id) => deleteTask(id)));
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
    } catch (err) {
      console.error(err);
      if (!isSameView()) return;
      onError("Не удалось удалить все выбранные задачи. План обновлён с сервера.");
      loadTasks();
    } finally {
      deletingViewRef.current = null;
      if (missedRefreshRef.current && isSameView()) loadTasks();
    }
  };

  const onDragStart = (e, taskId) => {
    const { index, taskIds } = beginDrag(taskId);
    const card = e.currentTarget.closest(".day-task-item");
    if (card && e.dataTransfer) {
      const dragPreview = document.createElement("div");
      dragPreview.className = "day-task-drag-preview";
      dragPreview.textContent = "Перемещение задач";
      document.body.appendChild(dragPreview);
      e.dataTransfer.setDragImage(dragPreview, 24, 18);
      requestAnimationFrame(() => dragPreview.remove());
      e.dataTransfer.effectAllowed = "move";
      try {
        e.dataTransfer.setData("text/plain", JSON.stringify({ index, taskIds }));
      } catch { /* setData может бросить в некоторых браузерах */ }
    }
  };

  const onDragOver = (e, targetId) => {
    e.preventDefault();
    const position = getPositionAt(targetId, e.currentTarget, e.clientY);
    if (position) scheduleSwap(targetId, position);
    else cancelSwap();
  };

  const onTrashDragOver = (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    activateTrash(true);
  };

  const onTrashDragLeave = (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    activateTrash(false);
  };

  const onTrashDrop = (e) => {
    e.preventDefault();
    deleteDraggedTasks();
  };

  const onTouchStart = (e, taskId) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, taskId };
  };

  const onTouchMove = (e) => {
    const start = touchStartRef.current;
    const touch = e.touches[0];
    if (start === null || !touch) return;

    if (dragIndexRef.current === null) {
      const distance = Math.hypot(touch.clientX - start.x, touch.clientY - start.y);
      if (distance < TOUCH_DRAG_THRESHOLD_PX) return;
      beginDrag(start.taskId);
    }

    const target = document.elementFromPoint(touch.clientX, touch.clientY);
    if (!target) {
      cancelSwap();
      return;
    }

    if (target.closest(".day-task-trash")) {
      cancelSwap();
      activateTrash(true);
      return;
    }
    if (trashActiveRef.current) activateTrash(false);

    const taskEl = target.closest("[data-task-id]");
    if (!taskEl) {
      cancelSwap();
      return;
    }

    const targetId = Number(taskEl.dataset.taskId);
    const position = getPositionAt(targetId, taskEl, touch.clientY);
    if (position) scheduleSwap(targetId, position);
    else if (position === undefined) cancelSwap();
  };

  const onTouchEnd = () => {
    const wasDragging = dragIndexRef.current !== null;
    const shouldDelete = trashActiveRef.current;
    touchStartRef.current = null;
    if (shouldDelete) deleteDraggedTasks();
    else if (wasDragging) finishDrag();
  };

  const onTouchCancel = () => {
    const wasDragging = dragIndexRef.current !== null;
    touchStartRef.current = null;
    activateTrash(false);
    if (wasDragging) finishDrag();
  };

  return {
    dragIndex,
    draggedTaskIds,
    draggedTaskIdsRef,
    deletingViewRef,
    isTrashActive,
    isDragging: () => dragIndexRef.current !== null,
    onDragStart,
    onDragOver,
    onDragEnd: finishDrag,
    onTrashDragOver,
    onTrashDragLeave,
    onTrashDrop,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onTouchCancel,
  };
}
