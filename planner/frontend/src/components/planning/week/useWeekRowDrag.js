import { useMemo, useRef, useState } from "react";
import { orderAfterDrag, sortWeekTasks, withTaskOrder } from "./weekTasks";

/** Порядок строк и его правка перетаскиванием: пока строку не отпустили, он только на экране. */
export default function useWeekRowDrag({ tasks, weekDays }, categories, saveOrder) {
  // { taskId, order } или null; order — order_index по id, null до первого сдвига.
  const [rowDrag, setRowDrag] = useState(null);
  const isBlockedRef = useRef(false);

  const order = rowDrag?.order;
  const sortedTasks = useMemo(
    () => sortWeekTasks(order ? withTaskOrder(tasks, order) : tasks, categories, weekDays),
    [tasks, order, categories, weekDays]
  );

  // Полоска тянется сама по себе. Пальцем строку берут только за ручку:
  // долгое касание названия открывает правку.
  function notePress({ target, pointerType }) {
    isBlockedRef.current =
      !!target.closest("[data-grip]") || (pointerType === "touch" && !target.closest(".week-row-drag"));
  }

  function startDrag(event, taskId) {
    if (isBlockedRef.current) event.preventDefault();
    else setRowDrag({ taskId, order: null });
  }

  function dragOver(event, overTaskId) {
    if (!rowDrag) return;
    event.preventDefault();
    if (rowDrag.taskId === overTaskId) return;

    const nextOrder = orderAfterDrag(sortedTasks, rowDrag.taskId, overTaskId, weekDays);
    if (nextOrder) setRowDrag({ ...rowDrag, order: nextOrder });
  }

  function endDrag() {
    if (!rowDrag) return;
    setRowDrag(null);
    saveOrder(sortedTasks.map((task) => task.id));
  }

  return { sortedTasks, dragTaskId: rowDrag?.taskId ?? null, notePress, startDrag, dragOver, endDrag };
}
