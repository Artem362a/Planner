import { useState } from "react";
import {
  applyWeekTemplate,
  createWeekTemplate,
  deleteWeekTemplate,
  fetchWeekTemplates,
} from "../../../api/tasks";
import { weekTaskToTemplateTask } from "./weekTemplates";

/** Список шаблонов недели и окна «Сохранить как шаблон» и «Применить шаблон». */
export default function useWeekTemplates(view, sortedTasks, status) {
  const [templates, setTemplates] = useState([]);
  const [isSaveOpen, setIsSaveOpen] = useState(false);
  const [isListOpen, setIsListOpen] = useState(false);

  async function loadTemplates() {
    try {
      const data = await fetchWeekTemplates();
      setTemplates(Array.isArray(data) ? data : []);
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  function openSave() {
    status.clearError();
    setIsSaveOpen(true);
  }

  function closeSave() {
    setIsSaveOpen(false);
    status.clearError();
  }

  async function openList() {
    const loaded = await loadTemplates();
    status.setActionError(loaded ? "" : "Не удалось загрузить шаблоны");
    setIsListOpen(true);
  }

  function closeList() {
    setIsListOpen(false);
    status.clearError();
  }

  async function saveWeekAs(name, color) {
    if (!name.trim()) return;

    await status.runSaving(async (isStillOpen) => {
      await createWeekTemplate({
        name: name.trim(),
        color,
        tasks: sortedTasks.map((task) => weekTaskToTemplateTask(task, view.weekStart)),
      });
      if (isStillOpen()) setIsSaveOpen(false);
      await loadTemplates();
    }, "Не удалось сохранить шаблон", name.trim());
  }

  async function apply(templateId) {
    await status.runSaving(async (isStillOpen) => {
      // Через общую очередь: после неё неделя перечитается сама.
      await view.store.push({
        week: view.week,
        apply: (tasks) => tasks,
        send: () => applyWeekTemplate(templateId, view.week),
        timeoutText: "Сервер не ответил вовремя. Шаблон мог примениться — проверь неделю, прежде чем применять снова",
      });
      if (isStillOpen()) setIsListOpen(false);
    }, "Не удалось применить шаблон", templates.find(({ id }) => id === templateId)?.name);
  }

  async function remove(template) {
    if (!window.confirm(`Удалить шаблон "${template.name}"?`)) return;

    status.clearError();
    try {
      await deleteWeekTemplate(template.id);
      setTemplates((prev) => prev.filter((t) => t.id !== template.id));
    } catch (e) {
      status.reportFailure(e, "Не удалось удалить шаблон");
    }
  }

  function replace(updated) {
    setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
  }

  return {
    templates, isSaveOpen, openSave, closeSave, isListOpen, openList, closeList,
    saveWeekAs, apply, remove, replace,
  };
}
