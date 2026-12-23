import { addDays, formatLocalDate } from "../../../utils/dates";
import { weekDayOffset } from "./weekDates";

export function emptyTaskForm(category = "") {
  return {
    name: "",
    category,
    important: false,
    startOffset: 0,
    endOffset: 0,
    rangeAnchor: null,
    rangeTouched: false,
    taskType: "normal",
    repeatDays: [],
    volumeValue: "",
    volumeUnit: "",
    isVolume: false,
    subtasks: [],
  };
}

export function taskToForm(task, weekStart, defaultCategory) {
  return {
    name: task.name || "",
    category: task.category || defaultCategory,
    important: !!task.important,
    startOffset: weekDayOffset(task.start_date, weekStart),
    endOffset: weekDayOffset(task.end_date, weekStart),
    rangeAnchor: null,
    rangeTouched: false,
    // Объём — флажок поверх типа: «volume» = обычная задача с объёмом,
    // повторяющаяся с объёмом остаётся recurring с volume_value.
    taskType: task.task_type === "volume" ? "normal" : task.task_type || "normal",
    isVolume: task.task_type === "volume" || task.volume_value != null,
    repeatDays: task.repeat_days || [],
    volumeValue: task.volume_value ?? "",
    volumeUnit: task.volume_unit ?? "",
    subtasks: task.subtasks || [],
  };
}

export function formToTaskBody(form, weekStart, editingTask) {
  const isRecurring = form.taskType === "recurring";
  const startOffset = isRecurring ? 0 : form.startOffset;
  const endOffset = isRecurring ? 6 : form.endOffset;

  // Форма показывает только видимую неделю, а задача может быть длиннее.
  // Пока диапазон и тип не меняли, оставляем её даты: иначе сервер удалит
  // дни за пределами этой недели.
  const keepsRange =
    !!editingTask &&
    !form.rangeTouched &&
    isRecurring === (editingTask.task_type === "recurring");

  return {
    name: form.name.trim(),
    start_date: keepsRange ? editingTask.start_date : formatLocalDate(addDays(weekStart, startOffset)),
    end_date: keepsRange ? editingTask.end_date : formatLocalDate(addDays(weekStart, endOffset)),
    category: form.category || null,
    important: form.important,
    status: editingTask?.status ?? 0,
    task_type: form.isVolume && form.taskType === "normal" ? "volume" : form.taskType,
    repeat_days: isRecurring ? form.repeatDays : [],
    volume_value: form.isVolume && form.volumeValue !== "" ? Number(form.volumeValue) : null,
    volume_unit: form.isVolume && form.volumeUnit.trim() ? form.volumeUnit.trim() : null,
    // У объёмной задачи прогресс — сам объём, подзадач у неё нет.
    subtasks: form.isVolume ? [] : form.subtasks,
  };
}

// Первый клик выбирает один день, второй растягивает диапазон от него.
export function pickRangeDay(form, dayIndex) {
  const anchor = form.rangeAnchor;
  return {
    ...form,
    startOffset: anchor === null ? dayIndex : Math.min(anchor, dayIndex),
    endOffset: anchor === null ? dayIndex : Math.max(anchor, dayIndex),
    rangeAnchor: anchor === null ? dayIndex : null,
    rangeTouched: true,
  };
}

export function toggleRepeatDay(form, dayIndex) {
  return {
    ...form,
    repeatDays: form.repeatDays.includes(dayIndex)
      ? form.repeatDays.filter((day) => day !== dayIndex)
      : [...form.repeatDays, dayIndex].sort((a, b) => a - b),
  };
}
