import { useRef, useState } from "react";
import { orderAfterDrag } from "./weekTasks";

/** Перетаскивание строк: порядок меняется сразу и возвращается, если не сохранился. */
export default function useWeekRowDrag({ tasks, setTasks, weekDays }, sortedTasks, saveOrder) {
  const [dragTaskId, setDragTaskId] = useState(null);
  const orderBeforeDragRef = useRef(new Map());

  function setOrder(orderById) {
    setTasks((prev) => prev.map((task) => (
      orderById.has(task.id) ? { ...task, order_index: orderById.get(task.id) } : task
    )));
  }

  function startDrag(taskId) {
    orderBeforeDragRef.current = new Map(tasks.map((task) => [task.id, task.order_index]));
    setDragTaskId(taskId);
  }

  function dragOver(event, overTaskId) {
    event.preventDefault();
    if (dragTaskId === null || dragTaskId === overTaskId) return;

    const nextOrder = orderAfterDrag(sortedTasks, dragTaskId, overTaskId, weekDays);
    if (nextOrder) setOrder(nextOrder);
  }

  async function endDrag() {
    setDragTaskId(null);
    const previousOrder = orderBeforeDragRef.current;
    const saved = await saveOrder(sortedTasks.map((task) => task.id));
    if (!saved) setOrder(previousOrder);
  }

  return { dragTaskId, startDrag, dragOver, endDrag };
}
