import { useState } from "react";
import {
  applyDayTemplate,
  createDayTemplate,
  deleteDayTemplate,
  fetchDayTemplates,
  updateDayTemplate,
} from "../../../../api/tasks";
import { formatPlanTime } from "../../../../utils/time";
import { errorText } from "../../errorText";
import { DAY_MINUTES } from "../planTimes";
import { DEFAULT_DAY_START } from "../useDayStart";
import { TEMPLATE_COLORS } from "../../../../utils/colors";
import { dayTasksToTemplate, projectTemplate } from "./templateTasks";

/** Шаблоны дня: сохранить план, применить к дню, удалить, редактировать на месте плана. */
export function useDayTemplates({
  dayString,
  editingTemplate,
  dayTasks,
  plannedTasks,
  dayStart,
  applyingState,
  watchView,
  onEditStart,
  onEditEnd,
  onError,
}) {
  const { tasks, loadTasks, showTemplate } = dayTasks;
  const { dayStartTime, setDayStartEdit, loadDayStart } = dayStart;
  const [isApplying, setIsApplying] = applyingState;
  const [isSaving, setIsSaving] = useState(false);

  const [isListOpen, setIsListOpen] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [listError, setListError] = useState("");
  // Подтверждение, когда применение шаблона уводит расписание за полночь: { template, endTime }.
  const [overflow, setOverflow] = useState(null);

  const [isSaveOpen, setIsSaveOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(TEMPLATE_COLORS[0]);
  const [saveError, setSaveError] = useState("");

  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState(TEMPLATE_COLORS[0]);
  // Сохранять ли начало дня в шаблон (галочка в режиме редактирования).
  const [keepsDayStart, setKeepsDayStart] = useState(false);

  const openList = async () => {
    onError("");
    try {
      setTemplates(await fetchDayTemplates());
      setIsListOpen(true);
    } catch (e) {
      console.error(e);
      onError(errorText(e, "Не удалось загрузить шаблоны."));
    }
  };

  const closeList = () => {
    setIsListOpen(false);
    setListError("");
  };

  // Если расписание (с учётом начала дня и уже существующих задач) выходит за
  // полночь — бэк это разрешает, поэтому сначала спрашиваем подтверждение.
  const apply = async (template, isConfirmed = false) => {
    if (isApplying) return;
    const { end, error } = projectTemplate(template, plannedTasks, dayStartTime);
    if (error) {
      setListError(error);
      setOverflow(null);
      return;
    }
    if (!isConfirmed && end > DAY_MINUTES) {
      setOverflow({ template, endTime: formatPlanTime(end) });
      return;
    }

    const isSameView = watchView();
    try {
      setIsApplying(true);
      setListError("");
      await applyDayTemplate(template.id, dayString);
      if (isSameView()) {
        // Шаблон мог задать начало дня — подтянем актуальные настройки.
        if (template.day_start) loadDayStart().catch(console.error);
        await loadTasks();
      }
      setIsListOpen(false);
    } catch (e) {
      setListError(
        e?.message?.includes("48")
          ? "План не может продолжаться более 48 часов от начала дня."
          : "Не удалось применить шаблон."
      );
    } finally {
      setOverflow(null);
      setIsApplying(false);
    }
  };

  const remove = async (template) => {
    if (!window.confirm(`Удалить шаблон "${template.name}"?`)) return;
    setListError("");
    try {
      await deleteDayTemplate(template.id);
      setTemplates((prev) => prev.filter((item) => item.id !== template.id));
    } catch (e) {
      console.error(e);
      setListError(errorText(e, "Не удалось удалить шаблон."));
    }
  };

  const openSave = () => {
    setSaveError("");
    setIsSaveOpen(true);
  };

  const saveNew = async () => {
    if (!newName.trim() || isSaving) return;
    setSaveError("");
    setIsSaving(true);
    try {
      await createDayTemplate({
        name: newName,
        color: newColor,
        tasks: dayTasksToTemplate(tasks),
      });
      setIsSaveOpen(false);
      setNewName("");
      setNewColor(TEMPLATE_COLORS[0]);
    } catch (e) {
      console.error(e);
      setSaveError(errorText(e, "Не удалось сохранить шаблон."));
    } finally {
      setIsSaving(false);
    }
  };

  const startEdit = (template) => {
    setEditName(template.name || "");
    setEditColor(template.color || TEMPLATE_COLORS[0]);
    setKeepsDayStart(!!template.day_start);
    setDayStartEdit(template.day_start || DEFAULT_DAY_START);
    showTemplate(template);
    setIsListOpen(false);
    onEditStart(template);
  };

  const saveEdit = async () => {
    const name = editName.trim();
    if (!editingTemplate || isSaving || !name) return;
    const isSameView = watchView();
    onError("");
    setIsSaving(true);
    try {
      await updateDayTemplate(editingTemplate.id, {
        name,
        color: editColor,
        tasks: dayTasksToTemplate(tasks),
        // Пустая строка очищает day_start на бэке — шаблон перестаёт
        // трогать начало дня при импорте.
        day_start: keepsDayStart && dayStartTime ? dayStartTime.slice(0, 5) : "",
      });
      if (isSameView()) onEditEnd();
    } catch (e) {
      console.error(e);
      onError(errorText(e, "Не удалось сохранить шаблон."));
    } finally {
      setIsSaving(false);
    }
  };

  return {
    list: {
      isOpen: isListOpen,
      templates,
      error: listError,
      isApplying,
      open: openList,
      close: closeList,
      apply: (template) => apply(template),
      remove,
      edit: startEdit,
    },
    overflow: overflow && {
      ...overflow,
      confirm: () => apply(overflow.template, true),
      cancel: () => setOverflow(null),
    },
    save: {
      isOpen: isSaveOpen,
      isSaving,
      name: newName,
      setName: setNewName,
      color: newColor,
      setColor: setNewColor,
      error: saveError,
      open: openSave,
      close: () => setIsSaveOpen(false),
      submit: saveNew,
    },
    edit: {
      isSaving,
      name: editName,
      setName: setEditName,
      color: editColor,
      setColor: setEditColor,
      keepsDayStart,
      setKeepsDayStart,
      submit: saveEdit,
      cancel: onEditEnd,
    },
  };
}
