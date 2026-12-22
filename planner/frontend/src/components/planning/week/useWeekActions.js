import { toggleGoalDayItem, toggleGoalWeekItem } from "../../../api/goals";
import {
  createWeekTask,
  deleteWeekTask,
  logWeekTaskVolume,
  reorderWeekTasks,
  setWeekTaskWeekStatus,
  updateWeekTask,
} from "../../../api/tasks";
import { isWeekTaskDone, mergeSavedWeekTask } from "./weekTasks";

/** Действия с задачами и целями календаря. В режиме шаблона всё остаётся локальным. */
export default function useWeekActions(view, status) {
  const { week, weekDays, tasks, setTasks, isTemplateMode, isOnScreen } = view;

  // Над другой неделей сообщение сбивало бы с толку.
  function reportViewFailure(error, fallback) {
    if (isOnScreen()) status.reportFailure(error, fallback);
    else console.error(error);
  }

  function applySavedTask(taskId, saved) {
    if (!isOnScreen()) return;
    setTasks((prev) => prev.map((t) => (t.id === taskId ? mergeSavedWeekTask(t, saved) : t)));
  }

  async function persistUpdate(id, body) {
    if (!isTemplateMode) return await updateWeekTask(id, body);
    const existing = tasks.find((t) => t.id === id) || {};
    return { ...existing, ...body, id };
  }

  async function createTask(body) {
    const created = isTemplateMode
      ? { id: view.nextLocalTaskId(), order_index: tasks.length, ...body }
      : await createWeekTask(body);
    if (isOnScreen()) setTasks((prev) => [...prev, created]);
  }

  async function updateTask(task, body) {
    applySavedTask(task.id, await persistUpdate(task.id, { ...task, ...body }));
    // Прогресс по дням (day_status / day_volume) считается для недели —
    // перечитываем её, чтобы календарь не показал устаревшую заливку.
    if (!isTemplateMode) view.loadTasks();
  }

  async function toggleTask(task) {
    // Recurring: чекбокс закрывает/открывает все дни этой недели разом.
    // Остановка повтора (status=1) — отдельная кнопка в окне редактирования.
    const isWholeWeek =
      !isTemplateMode &&
      (task.task_type || "").trim() === "recurring" &&
      Number(task.status) !== 1;

    status.clearError();
    try {
      const saved = isWholeWeek
        ? await setWeekTaskWeekStatus(task.id, week, isWeekTaskDone(task, weekDays) ? 0 : 1)
        : await persistUpdate(task.id, { ...task, status: Number(task.status) === 1 ? 0 : 1 });
      applySavedTask(task.id, saved);
    } catch (e) {
      reportViewFailure(e, "Не удалось отметить задачу");
    }
  }

  async function deleteTask(task) {
    status.clearError();
    try {
      if (!isTemplateMode) await deleteWeekTask(task.id);
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
    } catch (e) {
      reportViewFailure(e, "Не удалось удалить задачу");
    }
  }

  // Возвращает, сохранился ли порядок.
  async function saveOrder(taskIds) {
    status.clearError();
    try {
      if (!isTemplateMode) await reorderWeekTasks(taskIds);
      return true;
    } catch (e) {
      reportViewFailure(e, "Не удалось сохранить порядок задач");
      return false;
    }
  }

  async function saveVolume(task, dateStr, amount) {
    await logWeekTaskVolume(task.id, dateStr, amount);
    await view.loadTasks();
  }

  // Отметить/снять отметку цели в конкретный день недели. Тип маркера решает,
  // какую ручку дёргать; после — перечитываем строки целей.
  async function toggleGoalMarker(row, marker) {
    status.clearError();
    try {
      if (marker.kind === "recurring") {
        await toggleGoalDayItem({ goal_id: row.goal_id, stage_id: null, day: marker.date });
      } else {
        const isStage = marker.kind === "stage";
        await toggleGoalWeekItem({
          kind: isStage ? "stage" : "goal",
          goal_id: row.goal_id,
          stage_id: isStage ? marker.stage_id : null,
          week_start: week,
        });
      }
      await view.loadGoalRows();
    } catch (e) {
      reportViewFailure(e, "Не удалось отметить цель");
    }
  }

  return { createTask, updateTask, toggleTask, deleteTask, saveOrder, saveVolume, toggleGoalMarker };
}
