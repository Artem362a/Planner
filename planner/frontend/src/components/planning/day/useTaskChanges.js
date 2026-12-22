import { useMemo, useRef, useState } from "react";

/**
 * Правки задач дня. PATCH заменяет весь список подзадач, поэтому запросы по
 * одной задаче идут по очереди и каждый собирается из ответа на предыдущий, а не
 * со снимка на экране. Пока запрос в пути, правка показана поверх rows — так её
 * не стирает перезагрузка дня, а при ошибке исчезает только она.
 */
export function useTaskChanges(rows, setRows) {
  const [pending, setPending] = useState([]); // [{ taskId, apply }]
  const queuesRef = useRef(new Map()); // taskId -> { tail, size, latest }

  // send(latestRow) отправляет запрос; строку из ответа кладём в rows.
  const enqueue = (taskId, send) => {
    const queues = queuesRef.current;
    const queue = queues.get(taskId) ?? {
      tail: Promise.resolve(),
      size: 0,
      latest: rows.find((row) => row.id === taskId),
    };
    queues.set(taskId, queue);
    queue.size += 1;

    const request = queue.tail.then(async () => {
      try {
        const saved = await send(queue.latest);
        if (saved?.id === taskId) {
          queue.latest = saved;
          setRows((prev) => prev.map((row) => (row.id === taskId ? saved : row)));
        }
        return saved;
      } finally {
        queue.size -= 1;
        if (queue.size === 0) queues.delete(taskId);
      }
    });
    queue.tail = request.catch(() => {});
    return request;
  };

  // apply(row) должна быть идемпотентной: она может лечь и на уже сохранённую строку.
  const change = async (taskId, apply, send) => {
    const entry = { taskId, apply };
    setPending((prev) => [...prev, entry]);
    try {
      return await enqueue(taskId, (row) => send(apply(row)));
    } finally {
      setPending((prev) => prev.filter((item) => item !== entry));
    }
  };

  const tasks = useMemo(() => {
    if (pending.length === 0) return rows;
    return rows.map((row) =>
      pending.reduce((task, item) => (item.taskId === row.id ? item.apply(task) : task), row)
    );
  }, [rows, pending]);

  return { tasks, change, enqueue };
}

/** Отметка подзадачи; статус задачи следует за подзадачами. */
export function withSubtaskDone(task, subtaskId, done) {
  const subtasks = (task.subtasks || []).map((s) => (s.id === subtaskId ? { ...s, done } : s));
  if (subtasks.length === 0) return { ...task, subtasks };
  return { ...task, subtasks, status: subtasks.every((s) => s.done) ? 1 : 0 };
}
