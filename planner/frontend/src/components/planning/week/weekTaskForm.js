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
    repeatTouched: false,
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
    repeatTouched: false,
    volumeValue: task.volume_value ?? "",
    volumeUnit: task.volume_unit ?? "",
    subtasks: task.subtasks || [],
  };
}

// Отмеченный в форме день должен заработать, даже если даты задачи его не включали.
// Задачу длиннее недели не трогаем: у неё свои сроки.
function datesWithRepeatDays(task, repeatDays, weekStart) {
  const [monday, sunday] = [0, 6].map((day) => formatLocalDate(addDays(weekStart, day)));
  const { start_date, end_date } = task;
  if (start_date < monday || end_date > sunday) return { start_date, end_date };

  const dates = [start_date, end_date, ...repeatDays.map((day) => formatLocalDate(addDays(weekStart, day)))].sort();
  return { start_date: dates[0], end_date: dates.at(-1) };
}

// editingTask — задача, какой она стала к моменту сохранения: нетронутые дни берём у неё.
export function formToTaskBody(form, weekStart, editingTask) {
  const isRecurring = form.taskType === "recurring";
  const startOffset = isRecurring ? 0 : form.startOffset;
  const endOffset = isRecurring ? 6 : form.endOffset;

  // Форма показывает только видимую неделю, а задача может быть длиннее.
  // Пока диапазон и тип не меняли, оставляем её даты: иначе сервер удалит
  // дни за пределами этой недели.
  const keepsType = !!editingTask && isRecurring === (editingTask.task_type === "recurring");
  const keepsRange = keepsType && !form.rangeTouched;
  const repeatDays = keepsType && !form.repeatTouched ? editingTask.repeat_days || [] : form.repeatDays;

  const dates = keepsRange
    ? datesWithRepeatDays(editingTask, isRecurring && form.repeatTouched ? repeatDays : [], weekStart)
    : {
      start_date: formatLocalDate(addDays(weekStart, startOffset)),
      end_date: formatLocalDate(addDays(weekStart, endOffset)),
    };

  return {
    name: form.name.trim(),
    ...dates,
    category: form.category || null,
    important: form.important,
    status: editingTask?.status ?? 0,
    task_type: form.isVolume && form.taskType === "normal" ? "volume" : form.taskType,
    repeat_days: isRecurring ? repeatDays : [],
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
    repeatTouched: true,
    repeatDays: form.repeatDays.includes(dayIndex)
      ? form.repeatDays.filter((day) => day !== dayIndex)
      : [...form.repeatDays, dayIndex].sort((a, b) => a - b),
  };
}
