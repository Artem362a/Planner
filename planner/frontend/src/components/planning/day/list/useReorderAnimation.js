import { useEffect, useLayoutEffect, useRef } from "react";

/** Плавно сдвигает строки, уступающие место перетаскиваемым. Возвращает фабрику ref для строк. */
export function useReorderAnimation({ tasks, dragIndex, draggedTaskIdsRef, dayString, isTemplateMode }) {
  const itemsRef = useRef(new Map());
  const previousRectsRef = useRef(new Map());
  const previousOrderRef = useRef([]);

  useLayoutEffect(() => {
    const currentOrder = tasks.map((t) => t.id);
    const prevOrder = previousOrderRef.current;
    const orderChanged =
      prevOrder.length === currentOrder.length &&
      prevOrder.some((id, i) => id !== currentOrder[i]);

    const newRects = new Map();
    itemsRef.current.forEach((el, id) => {
      newRects.set(id, el.getBoundingClientRect());
    });

    if (orderChanged) {
      const movingTaskIds = new Set(draggedTaskIdsRef.current);

      newRects.forEach((nextRect, id) => {
        if (movingTaskIds.has(id)) return;

        const prevRect = previousRectsRef.current.get(id);
        if (!prevRect) return;

        const dy = prevRect.top - nextRect.top;
        if (Math.abs(dy) < 1) return;

        itemsRef.current.get(id).animate(
          [
            { transform: `translateY(${dy}px)` },
            { transform: "translateY(0)" },
          ],
          {
            duration: 180,
            easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
          }
        );
      });
    }

    previousRectsRef.current = newRects;
    previousOrderRef.current = currentOrder;
  }, [tasks, dragIndex, draggedTaskIdsRef]);

  useEffect(() => {
    if (isTemplateMode) return;
    previousRectsRef.current = new Map();
    previousOrderRef.current = [];
  }, [dayString, isTemplateMode]);

  return (taskId) => (el) => {
    if (el) itemsRef.current.set(taskId, el);
    else itemsRef.current.delete(taskId);
  };
}
