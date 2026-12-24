import { useMemo, useState } from "react";
import {
  clockAndDayOffsetToMinutes,
  formatPlanTime,
  splitExtendedMinutes,
} from "../../../../utils/time";
import { findCategoryInTitle, guessCategory } from "../../../../utils/categoryFromTitle";
import { errorText } from "../../errorText";
import { useResetOnChange } from "../useResetOnChange";
import { PLAN_LIMIT_MINUTES, hasSameOrder, sortTasksByTime, totalDuration } from "../planTimes";
import {
  createEmptyForm,
  defaultCategory,
  findOverlappingFixedTask,
  findShiftForInsert,
  getFloatingStart,
  previewFormTime,
  readFormTime,
  taskToForm,
} from "./taskForm";

/** Форма новой или существующей задачи: проверки, сохранение и сдвиг фиксированной задачи. */
export function useTaskEditor({
  dayTasks,
  plannedTasks,
  nextDayTasks,
  dayStartTime,
  categories,
  isTemplateMode,
  defaultRemindLead,
  savingState,
  watchView,
  onOpenChange,
  onError,
}) {
  const { taskRows, tasks, setTasks, enqueue, createTask, updateTask, reorderTasks } = dayTasks;
  // Защита от двойного сабмита: при плохом соединении пользователь жмёт
  // «Добавить» несколько раз и создаёт дубликаты задач.
  const [isSaving, setIsSaving] = savingState;
  const [isOpen, setIsOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState(null);
  const [insertBeforeId, setInsertBeforeId] = useState(null);
  const [form, setForm] = useState(() => createEmptyForm({}, defaultRemindLead));
  // Категорию выбрали руками — название задачи её больше не меняет.
  const [isCategoryPicked, setIsCategoryPicked] = useState(false);
  const [timeMode, setTimeMode] = useState("duration");
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [error, setError] = useState(null);
  // Вставка упирается в фиксированную задачу, ждём подтверждения: { body, shift }.
  // shift: { task, start, dayOffset } — куда сдвинется эта задача.
  const [conflict, setConflict] = useState(null);
  // Подтверждённый сдвиг, который не сохранился после создания задачи.
  const [unsavedShift, setUnsavedShift] = useState(null);

  const timePreview = useMemo(
    () =>
      previewFormTime({
        form,
        timeMode,
        nextDayTasks,
        plannedTasks,
        dayStartTime,
        editingTaskId,
        insertBeforeId,
      }),
    [form, timeMode, nextDayTasks, plannedTasks, dayStartTime, editingTaskId, insertBeforeId]
  );

  const changeForm = (changes) => setForm((prev) => ({ ...prev, ...changes }));

  // Категория, на которую указывает название новой задачи, проставляется сама.
  const isCategoryAuto = editingTaskId === null && !isCategoryPicked;
  const autoCategory = (title) => {
    // Слова категорий — только для задач дня, в шаблоне действуют лишь названия.
    const guess = isTemplateMode ? findCategoryInTitle : guessCategory;
    return guess(title, categories) ?? defaultCategory(categories);
  };

  const changeTitle = (title) =>
    changeForm({ title, ...(isCategoryAuto && { category: autoCategory(title) }) });

  // Категории загрузились позже или изменились, пока открыта форма.
  useResetOnChange(categories, () => {
    if (isCategoryAuto) changeForm({ category: autoCategory(form.title) });
  });

  const changeCategory = (category) => {
    setIsCategoryPicked(true);
    changeForm({ category });
  };

  const openCreate = (beforeTaskId = null) => {
    onOpenChange();
    setForm(createEmptyForm(categories, defaultRemindLead));
    setIsCategoryPicked(false);
    setTimeMode("duration");
    setNewSubtaskTitle("");
    setEditingTaskId(null);
    setUnsavedShift(null);
    setInsertBeforeId(beforeTaskId);
    setIsOpen(true);
  };

  const openEdit = (task) => {
    onOpenChange();
    setForm(taskToForm(task, categories, defaultRemindLead));
    setTimeMode(task.start_time ? "range" : "duration");
    setNewSubtaskTitle("");
    setEditingTaskId(task.id);
    setInsertBeforeId(null);
    setIsOpen(true);
  };

  const close = () => {
    onOpenChange();
    setIsOpen(false);
    setEditingTaskId(null);
    setInsertBeforeId(null);
    setUnsavedShift(null);
    setError(null);
    setTimeMode("duration");
  };

  const changeTime = (changes) => {
    changeForm(changes);
    setError(null);
  };

  const changeTimeMode = (mode) => {
    setTimeMode(mode);
    setError(null);
  };

  const addSubtask = () => {
    const title = newSubtaskTitle.trim();
    if (!title) return;
    const subtask = { id: Date.now(), title, done: false };
    setForm((prev) => ({ ...prev, subtasks: [...prev.subtasks, subtask] }));
    setNewSubtaskTitle("");
  };

  const removeSubtask = (id) =>
    setForm((prev) => ({ ...prev, subtasks: prev.subtasks.filter((s) => s.id !== id) }));

  const save = async (body, shift) => {
    if (isSaving) return;
    setIsSaving(true);
    const isSameView = watchView();
    let newTasks = taskRows;
    let created = null;
    let pendingShift = shift;
    try {
      if (editingTaskId === null) {
        created = await createTask(body);
        const index = taskRows.findIndex((t) => t.id === insertBeforeId);
        newTasks = [...taskRows];
        newTasks.splice(index === -1 ? newTasks.length : index, 0, created);
      } else {
        const updated = await enqueue(editingTaskId, () => updateTask(editingTaskId, body));
        newTasks = taskRows.map((t) => (t.id === editingTaskId ? updated : t));
      }

      if (pendingShift) {
        const { task, start, dayOffset } = pendingShift;
        const shifted = await enqueue(task.id, (row) =>
          updateTask(task.id, {
            ...(row || task),
            start_time: start,
            start_day_offset: dayOffset,
          })
        );
        newTasks = newTasks.map((t) => (t.id === shifted.id ? shifted : t));
        pendingShift = null;
      }

      if (body.start_time) {
        const sorted = sortTasksByTime(newTasks, dayStartTime);
        if (!hasSameOrder(sorted, newTasks)) {
          await reorderTasks(sorted.map((t) => t.id));
          newTasks = sorted;
        }
      }

      if (isSameView()) setTasks(newTasks);
      close();
    } catch (err) {
      console.error(err);
      const message = created
        ? "Задача создана, но порядок или сдвиг задач не сохранился. Сохраните ещё раз."
        : errorText(err, "Не удалось сохранить задачу.");
      if (created && !isSameView()) {
        close();
        onError(message);
        return;
      }
      if (created) {
        // Повтор должен доделать оставшиеся шаги, а не создать вторую задачу.
        setTasks(newTasks);
        setEditingTaskId(created.id);
        setInsertBeforeId(null);
      }
      setUnsavedShift(pendingShift);
      setError(message);
      setIsOpen(true);
    } finally {
      setIsSaving(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    if (!form.title.trim()) return;

    const { error: timeError, startTime, startDayOffset, durationMin } = readFormTime(form, timeMode);
    if (timeError) {
      setError(timeError);
      return;
    }

    if (durationMin) {
      const otherTasks = tasks.filter((t) => t.id !== editingTaskId);
      if (totalDuration(otherTasks) + durationMin > PLAN_LIMIT_MINUTES) {
        setError("План не может продолжаться более 48 часов.");
        return;
      }
    }

    if (timePreview?.exceedsLimit) {
      setError("План не может продолжаться более 48 часов от начала дня.");
      return;
    }

    // PATCH без статуса тоже сбросил бы отметку: на бэкенде у поля дефолт 0.
    const editedTask = tasks.find((t) => t.id === editingTaskId);
    const body = {
      title: form.title,
      start_time: startTime,
      start_day_offset: startDayOffset,
      duration_min: durationMin,
      priority: form.priority,
      category: form.category,
      status: editedTask?.status ?? 0,
      subtasks: form.subtasks,
      insert_before_id: editingTaskId === null ? insertBeforeId : null,
      // -1 явно снимает напоминание (null бэкенд трактует как «не менять»).
      remind_lead_min: form.remind
        ? Math.max(0, Math.min(1440, Number(form.remind_lead) || 0))
        : -1,
    };

    // Без фиксированного времени (режим «Длительность») серверу нужен
    // якорь — текущее вычисленное время начала этой задачи в плане.
    if (form.remind && !startTime) {
      const anchor = splitExtendedMinutes(
        getFloatingStart({ plannedTasks, dayStartTime, editingTaskId, insertBeforeId })
      );
      body.remind_anchor_time = anchor.clock;
      body.remind_anchor_day_offset = anchor.dayOffset;
    }

    if (startTime) {
      const start = clockAndDayOffsetToMinutes(startTime, startDayOffset);
      const overlapping = findOverlappingFixedTask(plannedTasks, {
        start,
        durationMin,
        exceptId: editingTaskId,
      });
      if (overlapping) {
        setError(
          `Нельзя создать задачу с временем начала ${formatPlanTime(start)} — в это время уже есть задача «${overlapping.title}»`
        );
        return;
      }
    }

    if (editingTaskId === null && durationMin && insertBeforeId !== null) {
      const shift = findShiftForInsert({ plannedTasks, dayStartTime, insertBeforeId, durationMin });
      if (shift?.dayOffset > 1) {
        setError("Зафиксированную задачу нельзя автоматически сдвинуть дальше следующего дня.");
        return;
      }
      if (shift) {
        setIsOpen(false);
        setConflict({ body, shift });
        return;
      }
    }

    await save(body, editingTaskId === null ? null : unsavedShift);
  };

  const confirmShift = () => {
    const { body, shift } = conflict;
    setConflict(null);
    save(body, shift);
  };

  const cancelShift = () => {
    setConflict(null);
    setIsOpen(true);
  };

  return {
    isOpen,
    isNew: editingTaskId === null,
    isSaving,
    form,
    timeMode,
    timePreview,
    newSubtaskTitle,
    error,
    openCreate,
    openEdit,
    close,
    changeForm,
    changeTitle,
    changeCategory,
    changeTime,
    changeTimeMode,
    setNewSubtaskTitle,
    addSubtask,
    removeSubtask,
    submit,
    pendingShift: conflict?.shift ?? null,
    confirmShift,
    cancelShift,
  };
}
