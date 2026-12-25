import { useState } from "react";
import { emptyTaskForm, formToTaskBody, taskToForm } from "./weekTaskForm";
import { getDefaultCategoryKey } from "./weekTasks";

/** Окно создания и правки задачи недели. */
export default function useWeekTaskEditor({ weekStart, categories, status, createTask, updateTask }) {
  const [isOpen, setIsOpen] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [form, setForm] = useState(() => emptyTaskForm());

  function openCreate() {
    setEditingTask(null);
    setForm(emptyTaskForm(getDefaultCategoryKey(categories)));
    status.clearError();
    setIsOpen(true);
  }

  function openEdit(task) {
    setEditingTask(task);
    setForm(taskToForm(task, weekStart, getDefaultCategoryKey(categories)));
    status.clearError();
    setIsOpen(true);
  }

  function close() {
    status.clearError();
    setIsOpen(false);
    setEditingTask(null);
  }

  // Пока окно открыто, выбранную категорию могли удалить.
  function keepKnownCategory(knownCategories) {
    setForm((prev) => ({
      ...prev,
      category:
        prev.category && knownCategories[prev.category]
          ? prev.category
          : getDefaultCategoryKey(knownCategories),
    }));
  }

  async function save() {
    if (!form.name.trim()) return;

    await status.runSaving(async (isStillOpen) => {
      // Пока окно открыто, прежние изменения задачи могли сохраниться или сорваться.
      if (editingTask) await updateTask(editingTask, (task) => formToTaskBody(form, weekStart, task));
      else await createTask(formToTaskBody(form, weekStart, null));
      if (isStillOpen()) close();
    }, "Не удалось сохранить задачу", form.name.trim());
  }

  return { isOpen, isNew: !editingTask, form, setForm, openCreate, openEdit, close, save, keepKnownCategory };
}
