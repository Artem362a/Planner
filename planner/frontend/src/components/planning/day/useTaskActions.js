import { useState } from "react";
import { logDayTaskVolume } from "../../../api/tasks";
import { splitExtendedTime } from "../../../utils/time";
import { errorText } from "../errorText";
import { withSubtaskDone } from "./useTaskChanges";

/** Действия над задачей прямо в плане, без редактора. */
export function useTaskActions({ dayString, dayTasks, defaultRemindLead, onDeleted, onError }) {
  const { setTasks, changeTask, enqueue, updateTask, deleteTask } = dayTasks;
  // Текст новой подзадачи по id задачи.
  const [subtaskDrafts, setSubtaskDrafts] = useState({});

  // Возвращает, удалось ли сохранить. extra — поля только для запроса.
  const saveTaskChange = async (taskId, apply, extra = {}) => {
    onError("");
    try {
      await changeTask(taskId, apply, (row) => updateTask(taskId, { ...row, ...extra }));
      return true;
    } catch (err) {
      console.error(err);
      onError(errorText(err, "Не удалось сохранить изменения задачи."));
      return false;
    }
  };

  const toggleStatus = (task) => {
    const nextStatus = task.status === 1 ? 0 : 1;
    return saveTaskChange(task.id, (t) => ({ ...t, status: nextStatus }));
  };

  const toggleReminder = async (task) => {
    if (task.status === 1) return;
    // Вкл — с дефолтным N из настроек, выкл — «-1» снимает напоминание.
    const nextLead = task.remind_lead_min != null ? null : defaultRemindLead;
    const extra = { remind_lead_min: nextLead ?? -1 };
    // Без фиксированного времени (режим «Длительность») серверу нужен
    // якорь — снимок текущего вычисленного времени начала задачи.
    if (!task.start_time) {
      const anchor = splitExtendedTime(task.computed_start_time);
      extra.remind_anchor_time = anchor.clock;
      extra.remind_anchor_day_offset = anchor.dayOffset;
    }
    await saveTaskChange(task.id, (t) => ({ ...t, remind_lead_min: nextLead }), extra);
  };

  // Ошибку показывает сам VolumeLogControl.
  const saveVolume = (task, done) =>
    enqueue(task.id, () => logDayTaskVolume(dayString, task.id, done));

  const removeTask = async (task) => {
    onError("");
    try {
      await deleteTask(task.id);
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
      onDeleted([task.id]);
    } catch (err) {
      console.error(err);
      onError(errorText(err, "Не удалось удалить задачу."));
    }
  };

  const setSubtaskDraft = (task, title) =>
    setSubtaskDrafts((prev) => ({ ...prev, [task.id]: title }));

  const addSubtask = async (task) => {
    const draft = subtaskDrafts[task.id] || "";
    const title = draft.trim();
    if (!title) return;

    const newSub = { id: Date.now(), title, done: false };
    setSubtaskDraft(task, "");
    const saved = await saveTaskChange(task.id, (t) => {
      const subtasks = t.subtasks || [];
      return subtasks.some((s) => s.id === newSub.id) ? t : { ...t, subtasks: [...subtasks, newSub] };
    });
    if (!saved) {
      // Вернуть текст, если за это время не начали вводить новый.
      setSubtaskDrafts((prev) => (prev[task.id] ? prev : { ...prev, [task.id]: draft }));
    }
  };

  const removeSubtask = (task, subtask) =>
    saveTaskChange(task.id, (t) => ({
      ...t,
      subtasks: (t.subtasks || []).filter((s) => s.id !== subtask.id),
    }));

  const toggleSubtask = (task, subtask) =>
    saveTaskChange(task.id, (t) => withSubtaskDone(t, subtask.id, !subtask.done));

  return {
    toggleStatus,
    toggleReminder,
    saveVolume,
    removeTask,
    subtaskDrafts,
    setSubtaskDraft,
    addSubtask,
    removeSubtask,
    toggleSubtask,
  };
}
