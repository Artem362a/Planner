import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import TemplatePreview from "../../components/planning/TemplatePreview";
import TemplateColorPicker from "../../components/planning/TemplateColorPicker";
import { formatPlanDate } from "../../utils/dates";
import CategorySelect from "../../components/forms/CategorySelect";
import CategoryManagerModal from "../../components/categories/CategoryManagerModal";
import ModalDialog from "../../components/ModalDialog";
import { CategoryIcon, PlusIcon, ChevronIcon } from "../../components/icons";
import { VOLUME_UNIT_SUGGESTIONS } from "../../utils/volume";
import { actionErrorText } from "../../utils/actionError";
import WeekScheduleModal from "../../components/schedule/WeekScheduleModal";
import { fetchScheduleSubscription } from "../../api/schedule";
import {
  fetchGoalsWeekGrid,
  toggleGoalWeekItem,
  toggleGoalDayItem,
} from "../../api/goals";
import {
  fetchCategories,
  createWeekTemplate,
  fetchWeekTemplates,
  applyWeekTemplate,
  updateWeekTemplate,
  deleteWeekTemplate,
  fetchWeekTasks,
  createWeekTask,
  updateWeekTask,
  deleteWeekTask,
  reorderWeekTasks,
  setWeekTaskWeekStatus,
  logWeekTaskVolume,
} from "../../api/tasks";
import WeekVolumePopover from "../../components/planning/week/WeekVolumePopover";


function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseLocalDate(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function getMonday(d) {
  const date = new Date(d);
  const day = date.getDay();
  const diff = (day === 0 ? -6 : 1) - day;
  date.setDate(date.getDate() + diff);
  date.setHours(0, 0, 0, 0);
  return date;
}

function categoriesArrayToMap(items) {
  const result = {};
  for (const item of items) {
    result[item.key] = {
      id: item.id,
      title: item.title,
      color: item.color,
      icon: item.icon || "tag",
    };
  }
  return result;
}

function getDefaultCategoryKey(categories) {
  if (categories.home) return "home";
  const keys = Object.keys(categories);
  return keys[0] || "";
}

const WEEK_DAY_LABELS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

// Та же палитра, что у шаблонов дня (DayPlanFull).
const TEMPLATE_COLORS = [
  "#9B7BE8", "#7C67D8", "#5A6FD1", "#6F8EDB", "#7EA7F2", "#4FA3E0",
  "#67C5D8", "#48B8B0", "#5FD6C0", "#3FAE8C", "#72C99F", "#63B85E",
  "#8BCB6F", "#A0B455", "#B9C86A", "#D5C65F", "#E5B84E", "#F0B36A",
  "#E68A4F", "#E99A6D", "#E06A5E", "#F1848E", "#C95576", "#E36F9E",
  "#D985C7", "#B064C9", "#B97AD6", "#A6A2D8", "#7E88A8", "#95A0BF",
];

function startOfToday() {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now;
}

function isTaskOverdue(task) {
  if (Number(task.status) === 1) return false;
  if ((task.task_type || "").trim() === "recurring") return false;
  if (!task.end_date) return false;

  const end = parseLocalDate(task.end_date);
  end.setHours(0, 0, 0, 0);

  return end < startOfToday();
}

// «Выполнено» для строки недельного плана. Обычная задача — по своему статусу.
// Recurring — когда закрыты все её дни этой недели (day_status): status=1 у
// самой recurring-задачи означает «повтор остановлен», а не «неделя выполнена».
function isWeekTaskDone(task, weekDays) {
  if (Number(task.status) === 1) return true;
  if ((task.task_type || "").trim() !== "recurring") return false;

  const dayStatus = task.day_status || {};
  const repeatDays = [...new Set((task.repeat_days || []).map(Number))].filter(
    (n) => !Number.isNaN(n)
  );
  // Дни вне диапазона задачи в day_status не попадают — считаем только те,
  // по которым реально созданы дневные задачи.
  const trackedDays = repeatDays
    .map((i) => weekDays[i]?.str)
    .filter((str) => str && str in dayStatus);

  return (
    trackedDays.length > 0 && trackedDays.every((str) => dayStatus[str] === 1)
  );
}

// PATCH /week-tasks не возвращает day_status — подхватываем его из прежнего
// состояния, иначе выполненные дни recurring-задачи «гаснут» до перезагрузки.
// Объём повторяющейся задачи сервер считает по неделе её start_date, а не по
// открытой неделе, — поэтому прогресс тоже берём из прежнего состояния.
function mergeSavedWeekTask(prevTask, saved) {
  if (!saved || !prevTask) return saved;
  const merged = { ...saved };
  if (!saved.day_status || Object.keys(saved.day_status).length === 0) {
    merged.day_status = prevTask.day_status || {};
  }
  if ((saved.task_type || "") === "recurring") {
    merged.day_volume = prevTask.day_volume || {};
    merged.volume_done = prevTask.volume_done || 0;
  }
  return merged;
}

function WeekPlannerPage() {
  const [searchParams] = useSearchParams();
  const initialDateParam = searchParams.get("date");
  const initialDate = initialDateParam
    ? parseLocalDate(initialDateParam)
    : new Date();

  const [dragTaskId, setDragTaskId] = useState(null);
  const orderBeforeDragRef = useRef(new Map());
  const [weekStart, setWeekStart] = useState(() => getMonday(initialDate));
  const [tasks, setTasks] = useState([]);
  const todayString = formatLocalDate(new Date());
  const [loading, setLoading] = useState(true);
  const [tasksError, setTasksError] = useState(false);
  const [goalRowsError, setGoalRowsError] = useState(false);

  const [categories, setCategories] = useState({});
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  // Защита от двойного сабмита при медленной сети (дубликаты задач).
  const [isSaving, setIsSaving] = useState(false);
  // Почему не удалось последнее действие. Показываем в открытом окне, а без
  // окна — над календарём.
  const [actionError, setActionError] = useState("");

  function reportFailure(error, fallback) {
    console.error(error);
    setActionError(actionErrorText(error, fallback));
  }

  const [form, setForm] = useState({
    name: "",
    category: "",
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
  });

  // Режим календаря недели: "view" — смотреть и отмечать выполненное,
  // "edit" — перетаскивать строки, править и удалять задачи.
  const [gridMode, setGridMode] = useState("view");
  const isEditMode = gridMode === "edit";

  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  // Окошко отметки объёма: { task, dayIndex, anchor } или null.
  const [volumeEdit, setVolumeEdit] = useState(null);

  const [isSaveTemplateOpen, setIsSaveTemplateOpen] = useState(false);
  const [isApplyTemplateOpen, setIsApplyTemplateOpen] = useState(false);
  const [isScheduleOpen, setIsScheduleOpen] = useState(false);
  const [scheduleConnected, setScheduleConnected] = useState(false);
  const [goalRows, setGoalRows] = useState([]);
  const [templateName, setTemplateName] = useState("");
  const [templateColor, setTemplateColor] = useState(TEMPLATE_COLORS[0]);
  const [templates, setTemplates] = useState([]);
  // Редактирование шаблона недели прямо в интерфейсе плана недели.
  const [editingTpl, setEditingTpl] = useState(null);
  const [editTplName, setEditTplName] = useState("");
  const [editTplColor, setEditTplColor] = useState(TEMPLATE_COLORS[0]);
  const isTemplateMode = !!editingTpl;
  // Синтетические id для локальных задач шаблона (отрицательные).
  const weekTplTaskIdRef = useRef(-1);

  // Что сейчас на экране: неделя или шаблон. Ответ запроса, начатого в другом
  // виде, применять нельзя — он подменил бы чужие задачи.
  const viewKey = editingTpl ? `template:${editingTpl.id}` : formatLocalDate(weekStart);
  const viewKeyRef = useRef(viewKey);
  const tasksRequestRef = useRef(0);
  const goalRowsRequestRef = useRef(0);

  useLayoutEffect(() => {
    viewKeyRef.current = viewKey;
  }, [viewKey]);

  // Для действий в самом календаре: над другой неделей сообщение сбивало бы с толку.
  function reportViewFailure(error, fallback) {
    if (viewKeyRef.current === viewKey) reportFailure(error, fallback);
    else console.error(error);
  }

  async function loadCategories() {
    try {
      const items = await fetchCategories();
      const mapped = categoriesArrayToMap(items || []);
      setCategories(mapped);

      setForm((prev) => ({
        ...prev,
        category:
          prev.category && mapped[prev.category]
            ? prev.category
            : getDefaultCategoryKey(mapped),
      }));
    } catch (e) {
      console.error(e);
    }
  }

  async function reloadCategories() {
    await loadCategories();
  }

  async function loadTasks(currentWeekStart) {
    const week = formatLocalDate(currentWeekStart);
    if (viewKeyRef.current !== week) return;
    const request = ++tasksRequestRef.current;
    const isStale = () => viewKeyRef.current !== week || tasksRequestRef.current !== request;

    setLoading(true);
    try {
      const data = await fetchWeekTasks(week);
      if (isStale()) return;
      setTasks(Array.isArray(data) ? data : []);
      setTasksError(false);
    } catch (e) {
      console.error(e);
      if (!isStale()) setTasksError(true);
    } finally {
      if (!isStale()) setLoading(false);
    }
  }

  async function loadGoalRows(currentWeekStart) {
    const week = formatLocalDate(currentWeekStart);
    if (viewKeyRef.current !== week) return;
    const request = ++goalRowsRequestRef.current;
    const isStale = () => viewKeyRef.current !== week || goalRowsRequestRef.current !== request;

    try {
      const data = await fetchGoalsWeekGrid(week);
      if (isStale()) return;
      setGoalRows(Array.isArray(data) ? data : []);
      setGoalRowsError(false);
    } catch (e) {
      console.error(e);
      if (!isStale()) setGoalRowsError(true);
    }
  }

  // Перед показом другой недели: задачи прежней не должны остаться под новым
  // заголовком, если загрузка затянется или не удастся.
  function clearWeek() {
    setTasks([]);
    setGoalRows([]);
    setTasksError(false);
    setGoalRowsError(false);
    setActionError("");
    setLoading(true);
  }

  // Отметить/снять отметку цели в конкретный день недели. Тип маркера решает,
  // какую ручку дёргать; после — перечитываем строки целей.
  async function toggleGoalMarker(row, marker) {
    setActionError("");
    try {
      if (marker.kind === "stage") {
        await toggleGoalWeekItem({
          kind: "stage",
          goal_id: row.goal_id,
          stage_id: marker.stage_id,
          week_start: formatLocalDate(weekStart),
        });
      } else if (marker.kind === "recurring") {
        await toggleGoalDayItem({
          goal_id: row.goal_id,
          stage_id: null,
          day: marker.date,
        });
      } else {
        await toggleGoalWeekItem({
          kind: "goal",
          goal_id: row.goal_id,
          stage_id: null,
          week_start: formatLocalDate(weekStart),
        });
      }
      await loadGoalRows(weekStart);
    } catch (e) {
      reportViewFailure(e, "Не удалось отметить цель");
    }
  }

  async function loadWeekTemplates() {
    try {
      const data = await fetchWeekTemplates();
      setTemplates(Array.isArray(data) ? data : []);
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  async function openApplyTemplateModal() {
    const loaded = await loadWeekTemplates();
    setActionError(loaded ? "" : "Не удалось загрузить шаблоны");
    setIsApplyTemplateOpen(true);
  }

  function closeApplyTemplateModal() {
    setIsApplyTemplateOpen(false);
    setActionError("");
  }

  useEffect(() => {
    loadCategories();
  }, []);

  useEffect(() => {
    let active = true;

    function refreshScheduleConnection() {
      fetchScheduleSubscription()
        .then((value) => {
          if (!active) return;
          const connected = Boolean(value?.connected);
          setScheduleConnected(connected);
          if (!connected) setIsScheduleOpen(false);
        })
        .catch(() => {
          if (active) setScheduleConnected(false);
        });
    }

    function handleVisibility() {
      if (document.visibilityState === "visible") refreshScheduleConnection();
    }

    refreshScheduleConnection();
    window.addEventListener("focus", refreshScheduleConnection);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshScheduleConnection);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  useEffect(() => {
    if (isTemplateMode) return; // в режиме шаблона задачи засеяны локально
    loadTasks(weekStart);
    loadGoalRows(weekStart);
  }, [weekStart, isTemplateMode]);

  // Вернулись на вкладку — обновляем список (задачи могли добавиться через бота).
  useEffect(() => {
    if (isTemplateMode) return;

    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (isModalOpen) return; // не сбрасываем состояние во время редактирования
      loadTasks(weekStart);
      loadGoalRows(weekStart);
    };

    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [weekStart, isTemplateMode, isModalOpen]);

  function goPrevWeek() {
    const d = new Date(weekStart);
    d.setDate(d.getDate() - 7);
    clearWeek();
    setWeekStart(d);
  }

  function goNextWeek() {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + 7);
    clearWeek();
    setWeekStart(d);
  }

  const weekEnd = useMemo(() => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + 6);
    return d;
  }, [weekStart]);

  const weekLabel = `${weekStart.toLocaleDateString(
    "ru-RU"
  )} – ${weekEnd.toLocaleDateString("ru-RU")}`;

  const weekDays = useMemo(() => {
    return Array.from({ length: 7 }).map((_, i) => {
      const d = new Date(weekStart);
      d.setDate(d.getDate() + i);
      d.setHours(0, 0, 0, 0);

      return {
        date: d,
        str: formatLocalDate(d),
        key: formatLocalDate(d),
      };
    });
  }, [weekStart]);

  const sortedTasks = useMemo(() => {
    return [...tasks].sort((a, b) => {
      const aDone = isWeekTaskDone(a, weekDays);
      const bDone = isWeekTaskDone(b, weekDays);

      if (aDone !== bDone) {
        return aDone ? 1 : -1;
      }

      const aImportant = !!a.important;
      const bImportant = !!b.important;

      if (aImportant !== bImportant) {
        return aImportant ? -1 : 1;
      }

      const aCategoryTitle =
        (categories[a.category]?.title || a.category || "яяя").toLowerCase();
      const bCategoryTitle =
        (categories[b.category]?.title || b.category || "яяя").toLowerCase();

      if (aCategoryTitle !== bCategoryTitle) {
        return aCategoryTitle.localeCompare(bCategoryTitle, "ru");
      }

      const orderA = a.order_index ?? 0;
      const orderB = b.order_index ?? 0;

      if (orderA !== orderB) {
        return orderA - orderB;
      }

      return (a.id ?? 0) - (b.id ?? 0);
    });
  }, [tasks, categories, weekDays]);

  function buildWeeklyTemplatePayload() {
    return {
      name: templateName.trim(),
      color: templateColor,
      tasks: sortedTasks.map((task) => {
        const start = parseLocalDate(task.start_date);
        const end = parseLocalDate(task.end_date);

        const startOffset = Math.round(
          (start.getTime() - weekStart.getTime()) / (1000 * 60 * 60 * 24)
        );
        const endOffset = Math.round(
          (end.getTime() - weekStart.getTime()) / (1000 * 60 * 60 * 24)
        );

        return {
          name: task.name,
          category: task.category,
          important: !!task.important,
          status: Number(task.status ?? 0),
          task_type: task.task_type || "normal",
          repeat_days: Array.isArray(task.repeat_days) ? task.repeat_days : [],
          volume_value: task.volume_value ?? null,
          volume_unit: task.volume_unit ?? null,
          start_offset: Math.max(0, Math.min(6, startOffset)),
          end_offset: Math.max(0, Math.min(6, endOffset)),
          subtasks: task.subtasks || [],
        };
      }),
    };
  }

  function openSaveTemplateModal() {
    setTemplateName("");
    setTemplateColor(TEMPLATE_COLORS[0]);
    setActionError("");
    setIsSaveTemplateOpen(true);
  }

  function closeSaveTemplateModal() {
    setIsSaveTemplateOpen(false);
    setActionError("");
  }

  async function saveWeekTemplateHandler() {
    if (isSaving || !templateName.trim()) return;

    setActionError("");
    try {
      setIsSaving(true);
      await createWeekTemplate(buildWeeklyTemplatePayload());
      setIsSaveTemplateOpen(false);
      setTemplateName("");
      await loadWeekTemplates();
    } catch (e) {
      reportFailure(e, "Не удалось сохранить шаблон");
    } finally {
      setIsSaving(false);
    }
  }

  async function applyWeekTemplateHandler(templateId) {
    if (isSaving) return;
    setActionError("");
    try {
      setIsSaving(true);
      await applyWeekTemplate(templateId, formatLocalDate(weekStart));
      await loadTasks(weekStart);
      setIsApplyTemplateOpen(false);
    } catch (e) {
      reportFailure(e, "Не удалось применить шаблон");
    } finally {
      setIsSaving(false);
    }
  }

  // offset (0–6) → дата в опорной (текущей) неделе и обратно
  const offsetToDateStr = (offset) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + (Number(offset) || 0));
    return formatLocalDate(d);
  };

  const mapTemplateTaskToWeek = (t, i) => {
    const startOffset = Number(t.start_offset) || 0;
    let endOffset = Number(t.end_offset);
    if (Number.isNaN(endOffset) || endOffset < startOffset) endOffset = startOffset;
    return {
      id: weekTplTaskIdRef.current--,
      name: t.name || "",
      category: t.category ?? null,
      important: !!t.important,
      status: 0,
      task_type: t.task_type || "normal",
      repeat_days: Array.isArray(t.repeat_days) ? t.repeat_days : [],
      volume_value: t.volume_value ?? null,
      volume_unit: t.volume_unit ?? null,
      subtasks: Array.isArray(t.subtasks) ? t.subtasks : [],
      start_date: offsetToDateStr(startOffset),
      end_date: offsetToDateStr(endOffset),
      order_index: i,
    };
  };

  function enterTemplateEdit(template) {
    weekTplTaskIdRef.current = -1;
    setEditingTpl(template);
    setEditTplName(template.name);
    setEditTplColor(template.color || TEMPLATE_COLORS[0]);
    setTasks((template.tasks || []).map(mapTemplateTaskToWeek));
    setTasksError(false);
    setGoalRowsError(false);
    setLoading(false); // незавершённая загрузка недели уже не относится к экрану
    closeApplyTemplateModal();
  }

  function exitTemplateEdit() {
    clearWeek();
    setEditingTpl(null); // эффект перезагрузит реальную неделю
  }

  async function saveTemplateEdit() {
    if (!editingTpl || isSaving) return;
    const cleaned = tasks.map((task) => {
      const start = parseLocalDate(task.start_date);
      const end = parseLocalDate(task.end_date);
      const startOffset = Math.round(
        (start.getTime() - weekStart.getTime()) / (1000 * 60 * 60 * 24)
      );
      let endOffset = Math.round(
        (end.getTime() - weekStart.getTime()) / (1000 * 60 * 60 * 24)
      );
      if (endOffset < startOffset) endOffset = startOffset;
      return {
        name: task.name,
        category: task.category,
        important: !!task.important,
        status: 0,
        task_type: task.task_type || "normal",
        repeat_days: Array.isArray(task.repeat_days) ? task.repeat_days : [],
        volume_value: task.volume_value ?? null,
        volume_unit: task.volume_unit ?? null,
        start_offset: Math.max(0, Math.min(6, startOffset)),
        end_offset: Math.max(0, Math.min(6, endOffset)),
        subtasks: task.subtasks || [],
      };
    });

    setActionError("");
    try {
      setIsSaving(true);
      const updated = await updateWeekTemplate(editingTpl.id, {
        name: editTplName.trim() || editingTpl.name,
        color: editTplColor,
        tasks: cleaned,
      });
      setTemplates((prev) =>
        prev.map((t) => (t.id === updated.id ? updated : t))
      );
      if (viewKeyRef.current === viewKey) exitTemplateEdit();
    } catch (e) {
      reportFailure(e, "Не удалось сохранить шаблон");
    } finally {
      setIsSaving(false);
    }
  }

  // CRUD, ветвящиеся по режиму: в шаблоне работаем с локальным массивом.
  const persistCreate = async (body) => {
    if (!isTemplateMode) return await createWeekTask(body);
    return {
      id: weekTplTaskIdRef.current--,
      order_index: tasks.length,
      status: 0,
      subtasks: [],
      ...body,
    };
  };
  const persistUpdate = async (id, body) => {
    if (!isTemplateMode) return await updateWeekTask(id, body);
    const existing = tasks.find((t) => t.id === id) || {};
    return { ...existing, ...body, id };
  };
  const persistDelete = async (id) => {
    if (!isTemplateMode) return await deleteWeekTask(id);
    return { ok: true };
  };
  const persistReorder = async (ids) => {
    if (!isTemplateMode) return await reorderWeekTasks(ids);
    return { ok: true };
  };

  async function deleteWeekTemplateHandler(template) {
    const ok = window.confirm(`Удалить шаблон "${template.name}"?`);
    if (!ok) return;

    setActionError("");
    try {
      await deleteWeekTemplate(template.id);
      setTemplates((prev) => prev.filter((t) => t.id !== template.id));
    } catch (e) {
      reportFailure(e, "Не удалось удалить шаблон");
    }
  }

  function applySavedTask(taskId, saved) {
    if (viewKeyRef.current !== viewKey) return;
    setTasks((prev) => prev.map((t) => (t.id === taskId ? mergeSavedWeekTask(t, saved) : t)));
  }

  async function toggleWeekTaskStatus(task) {
    setActionError("");
    // Recurring: чекбокс закрывает/открывает все дни этой недели разом.
    // Остановка повтора (status=1) — отдельная кнопка в окне редактирования.
    if (
      !isTemplateMode &&
      (task.task_type || "").trim() === "recurring" &&
      Number(task.status) !== 1
    ) {
      const nextStatus = isWeekTaskDone(task, weekDays) ? 0 : 1;

      try {
        const saved = await setWeekTaskWeekStatus(
          task.id,
          weekDays[0].str,
          nextStatus
        );
        applySavedTask(task.id, saved);
      } catch (e) {
        reportViewFailure(e, "Не удалось отметить задачу");
      }
      return;
    }

    const nextStatus = Number(task.status) === 1 ? 0 : 1;
    const updated = { ...task, status: nextStatus };

    try {
      const saved = await persistUpdate(task.id, updated);
      applySavedTask(task.id, saved);
    } catch (e) {
      reportViewFailure(e, "Не удалось отметить задачу");
    }
  }

  function openCreateModal() {
    setEditingTask(null);
    setForm({
      name: "",
      category: getDefaultCategoryKey(categories),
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
    });
    setActionError("");
    setNewSubtaskTitle("");
    setIsModalOpen(true);
  }

  function openEditModal(task) {
    const start = parseLocalDate(task.start_date);
    const end = parseLocalDate(task.end_date);

    const startOffset = Math.round(
      (start.getTime() - weekStart.getTime()) / (1000 * 60 * 60 * 24)
    );
    const endOffset = Math.round(
      (end.getTime() - weekStart.getTime()) / (1000 * 60 * 60 * 24)
    );

    setEditingTask(task);
    setForm({
      name: task.name || "",
      category: task.category || getDefaultCategoryKey(categories),
      important: !!task.important,
      startOffset: Math.max(0, Math.min(6, startOffset)),
      endOffset: Math.max(0, Math.min(6, endOffset)),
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
    });
    setActionError("");
    setNewSubtaskTitle("");
    setIsModalOpen(true);
  }

  function closeModal() {
    setActionError("");
    setIsModalOpen(false);
    setEditingTask(null);
  }

  function handleFormChange(e) {
    const { name, value, type, checked } = e.target;
    setForm((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value,
    }));
  }

  function addSubtaskToForm(e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }

    const title = newSubtaskTitle.trim();
    if (!title) return;

    const newSub = {
      id: Date.now(),
      title,
      done: false,
    };

    setForm((prev) => ({
      ...prev,
      subtasks: [...prev.subtasks, newSub],
    }));

    setNewSubtaskTitle("");
  }

  function removeSubtaskFromForm(id) {
    setForm((prev) => ({
      ...prev,
      subtasks: prev.subtasks.filter((s) => s.id !== id),
    }));
  }

  function toggleRepeatDay(dayIndex) {
    setForm((prev) => {
      const exists = prev.repeatDays.includes(dayIndex);

      return {
        ...prev,
        repeatDays: exists
          ? prev.repeatDays.filter((d) => d !== dayIndex)
          : [...prev.repeatDays, dayIndex].sort((a, b) => a - b),
      };
    });
  }

  function selectNormalRangeDay(dayIndex) {
    setForm((prev) => {
      if (prev.rangeAnchor === null || prev.rangeAnchor === undefined) {
        return {
          ...prev,
          startOffset: dayIndex,
          endOffset: dayIndex,
          rangeAnchor: dayIndex,
          rangeTouched: true,
        };
      }

      return {
        ...prev,
        startOffset: Math.min(prev.rangeAnchor, dayIndex),
        endOffset: Math.max(prev.rangeAnchor, dayIndex),
        rangeAnchor: null,
        rangeTouched: true,
      };
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (isSaving) return;
    if (!form.name.trim()) return;

    let startOffset = Number(form.startOffset);
    let endOffset = Number(form.endOffset);

    if (form.taskType === "recurring") {
      startOffset = 0;
      endOffset = 6;
    } else if (endOffset < startOffset) {
      endOffset = startOffset;
    }

    const startDate = new Date(weekStart);
    startDate.setDate(startDate.getDate() + startOffset);

    const endDate = new Date(weekStart);
    endDate.setDate(endDate.getDate() + endOffset);

    // Форма показывает только видимую неделю, а задача может быть длиннее.
    // Пока диапазон и тип не меняли, оставляем её даты: иначе сервер удалит
    // дни за пределами этой недели.
    const keepsRange =
      !!editingTask &&
      !form.rangeTouched &&
      (form.taskType === "recurring") === (editingTask.task_type === "recurring");

    const baseBody = {
      name: form.name.trim(),
      start_date: keepsRange ? editingTask.start_date : formatLocalDate(startDate),
      end_date: keepsRange ? editingTask.end_date : formatLocalDate(endDate),
      category: form.category || null,
      important: form.important,
      status: editingTask?.status ?? 0,
      task_type: form.isVolume && form.taskType === "normal" ? "volume" : form.taskType,
      repeat_days: form.taskType === "recurring" ? form.repeatDays : [],
      volume_value:
        form.isVolume && form.volumeValue !== ""
          ? Number(form.volumeValue)
          : null,
      volume_unit:
        form.isVolume && form.volumeUnit.trim()
          ? form.volumeUnit.trim()
          : null,
      // У объёмной задачи прогресс — сам объём, подзадач у неё нет.
      subtasks: form.isVolume ? [] : form.subtasks,
    };

    setActionError("");
    try {
      setIsSaving(true);
      if (!editingTask) {
        const created = await persistCreate(baseBody);
        if (viewKeyRef.current === viewKey) setTasks((prev) => [...prev, created]);
      } else {
        const updated = await persistUpdate(editingTask.id, {
          ...editingTask,
          ...baseBody,
        });
        applySavedTask(editingTask.id, updated);
        // Прогресс по дням (day_status / day_volume) считается для недели —
        // перечитываем её, чтобы календарь не показал устаревшую заливку.
        if (!isTemplateMode) loadTasks(weekStart);
      }

      closeModal();
    } catch (e) {
      reportFailure(e, "Не удалось сохранить задачу");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(task) {
    setActionError("");
    try {
      await persistDelete(task.id);
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
    } catch (e) {
      reportViewFailure(e, "Не удалось удалить задачу");
    }
  }

  // Дни этой недели, в которые можно отметить объём задачи.
  function volumeDayIndexes(task) {
    const repeat = new Set((task.repeat_days || []).map(Number));
    return weekDays
      .map((day, index) => ({ ...day, index }))
      .filter(({ str, index }) => {
        if (str < task.start_date || str > task.end_date) return false;
        if (task.task_type === "recurring" && repeat.size > 0) return repeat.has(index);
        return true;
      })
      .map(({ index }) => index);
  }

  // Клик по полоске — день под курсором, по названию — сегодня (или ближайший день задачи).
  function openVolumeEdit(task, event, fromBar) {
    const track = event.currentTarget
      .closest(".week-grid-row")
      ?.querySelector(".week-grid-days-track");
    const allowed = volumeDayIndexes(task);
    if (!track || allowed.length === 0) return;

    const rect = track.getBoundingClientRect();
    const columnWidth = rect.width / 7;
    const todayIndex = weekDays.findIndex(({ str }) => str === todayString);
    const wanted = fromBar
      ? Math.floor((event.clientX - rect.left) / columnWidth)
      : todayIndex >= 0 ? todayIndex : allowed[0];
    const dayIndex = allowed.reduce((best, index) =>
      Math.abs(index - wanted) < Math.abs(best - wanted) ? index : best
    );

    setVolumeEdit({
      task,
      dayIndex,
      anchor: {
        left: rect.left + dayIndex * columnWidth,
        width: columnWidth,
        top: rect.top,
        bottom: rect.bottom,
      },
    });
  }

  async function saveVolumeEdit(amount) {
    const { task, dayIndex } = volumeEdit;
    await logWeekTaskVolume(task.id, weekDays[dayIndex].str, amount);
    await loadTasks(weekStart);
  }


function getTaskProgressMeta(task) {
  const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
  const total = subtasks.length;
  const done = subtasks.filter((subtask) => !!subtask.done).length;
  const isDone = Number(task.status) === 1;

  return {
    total,
    done,
    progress: isDone ? 1 : total > 0 ? done / total : 0,
    hasSubtasks: total > 0,
    isDone,
  };
}

function renderWeekTaskBar(
  task,
  left,
  width,
  color,
  overdue = false,
  extraKey = "",
  onClick = undefined
) {
  const { total, done, progress, hasSubtasks, isDone } =
    getTaskProgressMeta(task);
  const barKey = `${task.id}-${extraKey}`;
  const clickable = onClick ? " is-clickable" : "";

  const baseClass =
    "week-grid-task-bar " +
    (task.important
      ? "week-grid-task-bar--important"
      : "week-grid-task-bar--normal") +
    (isDone ? " week-grid-task-bar--done" : "") +
    (overdue ? " week-grid-task-bar--overdue" : "") +
    clickable;

  if (isDone) {
    return (
      <div
        key={barKey}
        className={baseClass}
        style={{ left, width, backgroundColor: color }}
        onClick={onClick}
        title="Задача выполнена"
      />
    );
  }

  // Объёмная — та же полоска, что у подзадач: закрашена доля сделанного объёма.
  const isVolume = task.task_type === "volume" && !!task.volume_value;
  const volumeDone = Number(task.volume_done) || 0;
  const fill = isVolume ? Math.max(0, Math.min(1, volumeDone / task.volume_value)) : progress;

  if (!hasSubtasks && !isVolume) {
    return (
      <div
        key={barKey}
        className={baseClass}
        style={{ left, width, backgroundColor: color }}
        onClick={onClick}
      />
    );
  }

  return (
    <div
      key={barKey}
      className={
        "week-grid-task-progress" +
        (overdue ? " week-grid-task-progress--overdue" : "") +
            clickable
      }
      style={{ left, width }}
      onClick={onClick}
      title={
        isVolume
          ? `Сделано ${volumeDone} из ${task.volume_value}${task.volume_unit ? ` ${task.volume_unit}` : ""}`
          : `Выполнено ${done} из ${total} подзадач`
      }
    >
      <div
        className="week-grid-task-progress-track"
        style={{
          backgroundColor: overdue
            ? hexToRgba("#d46a6a", 0.22)
            : hexToRgba(color, 0.22),
          borderColor: overdue
            ? hexToRgba("#b94d4d", 0.34)
            : hexToRgba(color, 0.34),
        }}
      />
      {fill > 0 && (
        <div
          className="week-grid-task-progress-fill"
          style={{
            width: `${fill * 100}%`,
            backgroundColor: overdue ? "#d46a6a" : color,
          }}
        />
      )}
    </div>
  );
}

function hexToRgba(hex, alpha = 1) {
  if (!hex) return `rgba(187, 187, 187, ${alpha})`;

  const clean = hex.replace("#", "");
  const normalized =
    clean.length === 3
      ? clean
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : clean;

  const bigint = parseInt(normalized, 16);

  if (Number.isNaN(bigint)) {
    return `rgba(187, 187, 187, ${alpha})`;
  }

  const r = (bigint >> 16) & 255;
  const g = (bigint >> 8) & 255;
  const b = bigint & 255;

  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Каждый день recurring-задачи выполняется независимо (см. day.py), поэтому
// красим сегменты по факту конкретного дня (task.day_status). Соседние дни
// объединяем в один бар, только если у них совпадает статус.
// С объёмом каждый день повтора — отдельная клетка, закрашенная на долю
// недельной цели, которую он внёс (цель 5, три дня → «норма» дня = 5/3).
function renderRecurringTaskBar(task, color, weekDays = [], onClick = undefined) {
  const repeatDays = [...new Set((task.repeat_days || []).map(Number))]
    .filter((n) => !Number.isNaN(n))
    .sort((a, b) => a - b);

  if (repeatDays.length === 0) return null;

  // status=1 у самой недельной задачи для recurring означает «остановлена»
  // (архивирована, больше не генерирует дни) — красим как выполненную целиком.
  const isArchived = Number(task.status) === 1;
  const dayStatus = task.day_status || {};
  const clickable = onClick ? " is-clickable" : "";
  const barPosition = (start, end) => ({
    left: `calc(${start} * (100% / 7) + 6px)`,
    width: `calc(${end - start + 1} * (100% / 7) - 12px)`,
  });

  if (task.volume_value) {
    const dayVolume = task.day_volume || {};
    const tracked = repeatDays.filter((i) => {
      const str = weekDays[i]?.str;
      return str && (Object.keys(dayStatus).length === 0 || str in dayStatus);
    });
    const share = task.volume_value / Math.max(1, tracked.length || repeatDays.length);

    return repeatDays.map((dayIndex) => {
      const str = weekDays[dayIndex]?.str;
      const amount = Number(dayVolume[str]) || 0;
      const done = isArchived || dayStatus[str] === 1;
      const ratio = done && amount === 0 ? 1 : Math.max(0, Math.min(1, amount / share));
      return (
        <div
          key={`${task.id}-recurring-volume-${dayIndex}`}
          className={"week-grid-task-progress" + clickable}
          style={barPosition(dayIndex, dayIndex)}
          onClick={onClick}
          title={`${amount}${task.volume_unit ? ` ${task.volume_unit}` : ""} в этот день · за неделю ${task.volume_done || 0} из ${task.volume_value}`}
        >
          <div
            className="week-grid-task-progress-track"
            style={{ backgroundColor: hexToRgba(color, 0.22), borderColor: hexToRgba(color, 0.34) }}
          />
          {ratio > 0 && (
            <div className="week-grid-task-progress-fill" style={{ width: `${ratio * 100}%`, backgroundColor: color }} />
          )}
        </div>
      );
    });
  }

  const segments = [];
  let current = null;

  for (const dayIndex of repeatDays) {
    const dateStr = weekDays[dayIndex]?.str;
    const done = isArchived || dayStatus[dateStr] === 1;

    if (current && current.end === dayIndex - 1 && current.done === done) {
      current.end = dayIndex;
    } else {
      current = { start: dayIndex, end: dayIndex, done };
      segments.push(current);
    }
  }

  return segments.map((seg, segIndex) => (
    <div
      key={`${task.id}-recurring-${segIndex}`}
      className={
        "week-grid-task-bar " +
        (seg.start === seg.end ? "week-grid-task-bar--single " : "") +
        (task.important
          ? "week-grid-task-bar--important"
          : "week-grid-task-bar--normal") +
        (seg.done ? " week-grid-task-bar--done" : "") +
            clickable
      }
      style={{ ...barPosition(seg.start, seg.end), backgroundColor: color }}
      onClick={onClick}
      title={seg.done ? "Выполнено в этот день" : undefined}
    />
  ));
}

function handleDragStart(taskId) {
  orderBeforeDragRef.current = new Map(tasks.map((task) => [task.id, task.order_index]));
  setDragTaskId(taskId);
}

// Порядок строк задаёт sortedTasks: выполненные вниз, важные вверх, затем
// категория. Перетаскивание меняет order_index только внутри такой группы —
// между группами строка всё равно вернулась бы на место.
function weekRowGroupKey(task) {
  return [isWeekTaskDone(task, weekDays), !!task.important, task.category || ""].join("|");
}

function handleDragOver(e, overTaskId) {
  e.preventDefault();

  if (dragTaskId === null || dragTaskId === overTaskId) return;

  const ordered = [...sortedTasks];
  const fromIndex = ordered.findIndex((t) => t.id === dragTaskId);
  const toIndex = ordered.findIndex((t) => t.id === overTaskId);
  if (fromIndex === -1 || toIndex === -1) return;
  if (weekRowGroupKey(ordered[fromIndex]) !== weekRowGroupKey(ordered[toIndex])) return;

  const [moved] = ordered.splice(fromIndex, 1);
  ordered.splice(toIndex, 0, moved);
  const nextOrder = new Map(ordered.map((task, index) => [task.id, index]));

  setTasks((prev) =>
    prev.map((task) => ({ ...task, order_index: nextOrder.get(task.id) ?? task.order_index }))
  );
}

async function handleDragEnd() {
  setDragTaskId(null);
  const previousOrder = orderBeforeDragRef.current;

  setActionError("");
  try {
    await persistReorder(sortedTasks.map((t) => t.id));
  } catch (e) {
    setTasks((prev) => prev.map((task) => (
      previousOrder.has(task.id) ? { ...task, order_index: previousOrder.get(task.id) } : task
    )));
    reportViewFailure(e, "Не удалось сохранить порядок задач");
  }
}

  const errorNotice = actionError
    ? <p className="form-error-banner" role="alert">{actionError}</p>
    : null;
  const isDialogOpen = isModalOpen || isSaveTemplateOpen || isApplyTemplateOpen;

  return (
    <div className="app-wrapper week-planner-page">
      <div className="app">
        <header className="app-header">
          <div className="app-header-left">
            <Link to="/" className="back-link" aria-label="На главную">
              <ChevronIcon direction="left" size={18} />
            </Link>
          </div>

          <div className="app-header-center">
            {isTemplateMode
              ? `РЕДАКТИРОВАНИЕ ШАБЛОНА: ${editingTpl.name}`
              : `ПЛАН НА НЕДЕЛЮ ${formatPlanDate(formatLocalDate(weekStart), { year: "numeric" })}`}
          </div>

          <div className="app-header-right" />
        </header>

        <main className="day-page-main">
          <div className="day-big-card">
            <section className="day-tasks-page">
              <div className="page-tasks-wrapper">
                {isTemplateMode && (
                  <div className="template-edit-banner">
                    <div className="template-edit-banner-main">
                      <span className="template-edit-banner-label">✎ Шаблон:</span>
                      <input
                        type="text"
                        className="template-edit-banner-name"
                        aria-label="Название шаблона"
                        value={editTplName}
                        onChange={(e) => setEditTplName(e.target.value)}
                        placeholder="Название шаблона"
                      />
                      <TemplateColorPicker colors={TEMPLATE_COLORS} value={editTplColor} onChange={setEditTplColor} />
                    </div>
                    <div className="template-edit-banner-actions">
                      <button
                        type="button"
                        className="primary-btn"
                        onClick={saveTemplateEdit}
                        disabled={isSaving}
                      >
                        Сохранить шаблон
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={exitTemplateEdit}
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className={
                    "week-period-switcher" +
                    (isTemplateMode ? " is-template-disabled" : "")
                  }
                >
                  <button
                    type="button"
                    className="week-nav-btn"
                    onClick={goPrevWeek}
                    disabled={isTemplateMode}
                    aria-label="Предыдущая неделя"
                  >
                    <ChevronIcon direction="left" size={18} />
                  </button>

                  <h2 className="week-period-label">{weekLabel}</h2>

                  <button
                    type="button"
                    className="week-nav-btn"
                    onClick={goNextWeek}
                    disabled={isTemplateMode}
                    aria-label="Следующая неделя"
                  >
                    <ChevronIcon direction="right" size={18} />
                  </button>
                </div>

                <div
                  className={
                    "day-templates-buttons" +
                    (isTemplateMode ? " is-template-disabled" : "")
                  }
                >
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={isTemplateMode}
                    onClick={openSaveTemplateModal}
                  >
                    Сохранить как шаблон
                  </button>

                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={isTemplateMode}
                    onClick={openApplyTemplateModal}
                  >
                    Применить шаблон
                  </button>

                  {scheduleConnected && (
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={isTemplateMode}
                      onClick={() => setIsScheduleOpen(true)}
                    >
                      Расписание
                    </button>
                  )}

                  <div className="ui-segmented week-mode-toggle" role="group" aria-label="Режим календаря">
                    <button type="button" aria-pressed={!isEditMode} onClick={() => setGridMode("view")}>
                      Просмотр
                    </button>
                    <button type="button" aria-pressed={isEditMode} onClick={() => setGridMode("edit")}>
                      Редактирование
                    </button>
                  </div>
                </div>

                {!isDialogOpen && errorNotice}

                {(tasksError || goalRowsError) && (
                  <div className="form-error-banner" role="alert">
                    {tasksError ? "Не удалось загрузить задачи недели" : "Не удалось загрузить цели недели"}{" "}
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={loading}
                      onClick={() => {
                        loadTasks(weekStart);
                        loadGoalRows(weekStart);
                      }}
                    >
                      Повторить
                    </button>
                  </div>
                )}

                <div className="week-grid-excel">
                  <div className="week-grid-header">
                    <div className="week-grid-cell week-grid-cell--corner">
                      Задача
                    </div>

                    {weekDays.map(({ date, key, str }) => (
                      <div
                        key={key}
                        className={"week-grid-cell week-grid-cell--day" + (str === todayString ? " is-today" : "")}
                      >
                        {date.toLocaleDateString("ru-RU", {
                          weekday: "short",
                        })}
                        <br />
                        {date.getDate()}.{date.getMonth() + 1}
                      </div>
                    ))}
                  </div>

                  <div className="week-grid-body">
                    {sortedTasks.length === 0 && !loading && !tasksError && (
                      <div className="week-grid-empty">
                        Пока нет задач на эту неделю — добавь первую кнопкой «+»
                      </div>
                    )}

                    {sortedTasks.map((t) => {
                      const startIndex = weekDays.findIndex(
                        ({ str }) => str === t.start_date
                      );
                      const endIndex = weekDays.findIndex(
                        ({ str }) => str === t.end_date
                      );

                      const safeStart = startIndex === -1 ? 0 : startIndex;
                      const safeEnd = endIndex === -1 ? 6 : endIndex;
                      const color = categories[t.category]?.color || "#dcdcff";
                      const overdue = !isTemplateMode && isTaskOverdue(t);
                      const done = isWeekTaskDone(t, weekDays);
                      const hasVolume = !!t.volume_value && (t.task_type === "volume" || t.task_type === "recurring");
                      // Просмотр: клик по карточке отмечает выполнение, у объёмной —
                      // открывает отметку «сколько сделал» за день под курсором.
                      // Редактирование (и шаблон): клик открывает окно правки.
                      const onRowOpen = (fromBar) => (event) => {
                        if (isEditMode || isTemplateMode) return openEditModal(t);
                        if (hasVolume) return openVolumeEdit(t, event, fromBar);
                        return toggleWeekTaskStatus(t);
                      };

                      return (
                        <div
                          key={t.id}
                          className={
                            "week-grid-row-wrap" +
                            (isEditMode ? " is-edit" : "") +
                            (dragTaskId === t.id ? " is-dragging" : "")
                          }
                          draggable={isEditMode}
                          onDragStart={isEditMode ? () => handleDragStart(t.id) : undefined}
                          onDragOver={isEditMode ? (e) => handleDragOver(e, t.id) : undefined}
                          onDragEnd={isEditMode ? handleDragEnd : undefined}
                        >
                        <div
                          className={
                            "week-grid-row" +
                            (done ? " week-grid-row--done" : "") +
                            (overdue ? " week-grid-row--overdue" : "")
                          }
                        >
                          <div
                            className={
                              "week-grid-cell week-grid-cell--task-name" +
                              (t.important ? " week-grid-cell--task-name-important" : "") +
                              (done ? " week-grid-cell--task-name-done" : "") +
                              (overdue ? " week-grid-cell--task-name-overdue" : "")
                            }
                          >
                            {isEditMode && (
                              <span className="week-row-drag" aria-hidden="true">⋮⋮</span>
                            )}

                            <span
                              className="week-task-category-icon"
                              style={{
                                color,
                                backgroundColor: hexToRgba(color, 0.14),
                              }}
                            >
                              <CategoryIcon name={categories[t.category]?.icon || "tag"} />
                            </span>

                            <button type="button" className="week-row-title" onClick={onRowOpen(false)}>
                              <span className="week-task-name-text">
                                {done ? "✓ " : ""}
                                {t.name}
                              </span>
                            </button>

                            {isEditMode && (
                              <span className="week-row-actions">
                                <button
                                  type="button"
                                  className="week-row-action"
                                  aria-label={`Изменить «${t.name}»`}
                                  onClick={() => openEditModal(t)}
                                >
                                  ✎
                                </button>
                                <button
                                  type="button"
                                  className="week-row-action week-row-action--danger"
                                  aria-label={`Удалить «${t.name}»`}
                                  onClick={() => {
                                    if (window.confirm(`Удалить задачу «${t.name}»?`)) handleDelete(t);
                                  }}
                                >
                                  ×
                                </button>
                              </span>
                            )}
                          </div>

                          <div className="week-grid-days-track">
                            {weekDays.map(({ str }) => (
                              <div
                                key={str}
                                className={"week-grid-cell week-grid-cell--day-box" + (str === todayString ? " is-today" : "")}
                              />
                            ))}

                            {t.task_type === "recurring"
                            ? renderRecurringTaskBar(t, color, weekDays, onRowOpen(true))
                            : renderWeekTaskBar(
                                t,
                                `calc(${safeStart} * (100% / 7) + 6px)`,
                                `calc(${safeEnd - safeStart + 1} * (100% / 7) - 12px)`,
                                color,
                                overdue,
                                "range",
                                onRowOpen(true)
                              )}
                          </div>
                        </div>

                        </div>
                      );
                    })}

                    {!isTemplateMode && goalRows.length > 0 && (
                      <div className="week-grid-row week-grid-row--goals-sep">
                        <div className="week-grid-cell week-grid-cell--goals-sep-label">
                          Цели
                        </div>
                      </div>
                    )}

                    {!isTemplateMode &&
                      goalRows.map((row) => {
                        // В один день может попасть несколько этапов — группируем
                        // в массив, иначе совпадающие даты затирают друг друга.
                        const markersByDate = {};
                        row.markers.forEach((m) => {
                          (markersByDate[m.date] ||= []).push(m);
                        });
                        const cat = categories[row.category_key];
                        const goalColor = cat?.color || row.color || "#7ECF8A";
                        const goalIcon = cat?.icon || "target";

                        return (
                          <div
                            key={`goal-${row.goal_id}`}
                            className={
                              "week-grid-row week-grid-row--goal" +
                              (row.done ? " week-grid-row--done" : "")
                            }
                          >
                            <div
                              className={
                                "week-grid-cell week-grid-cell--task-name week-grid-cell--goal-name" +
                                (row.done
                                  ? " week-grid-cell--task-name-done"
                                  : "")
                              }
                            >
                              <span
                                className="week-task-category-icon"
                                style={{
                                  color: goalColor,
                                  backgroundColor: hexToRgba(goalColor, 0.14),
                                }}
                              >
                                <CategoryIcon name={goalIcon} />
                              </span>
                              <span className="week-task-name-text">
                                {row.title}
                              </span>
                            </div>

                            <div className="week-grid-days-track">
                              {weekDays.map(({ str }) => {
                                const dayMarkers = markersByDate[str] || [];
                                return (
                                  <div
                                    key={str}
                                    className={"week-grid-cell week-grid-cell--day-box" + (str === todayString ? " is-today" : "")}
                                  >
                                    {dayMarkers.length > 0 && (
                                      <div className="week-goal-cell-stack">
                                        {dayMarkers.map((marker) => (
                                          <div
                                            key={
                                              marker.stage_id ??
                                              `${marker.kind}-${marker.date}`
                                            }
                                            className="week-goal-cell"
                                          >
                                            <button
                                              type="button"
                                              className={
                                                "week-goal-marker" +
                                                (marker.done
                                                  ? " week-goal-marker--done"
                                                  : "")
                                              }
                                              style={{ "--goal-accent": goalColor }}
                                              onClick={() =>
                                                toggleGoalMarker(row, marker)
                                              }
                                              title={marker.title}
                                            >
                                              {marker.done ? "✓" : ""}
                                            </button>
                                            {marker.kind === "stage" && (
                                              <span className="week-goal-marker-label">
                                                {marker.title}
                                              </span>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>

                {loading && <div className="week-loading">Загрузка...</div>}

              </div>

              {volumeEdit && (() => {
                const task = volumeEdit.task;
                const day = weekDays[volumeEdit.dayIndex];
                const unit = task.volume_unit ? ` ${task.volume_unit}` : "";
                return (
                  <WeekVolumePopover
                    key={`${task.id}-${day.str}`}
                    anchor={volumeEdit.anchor}
                    dayLabel={day.date.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "numeric" })}
                    initialValue={String(task.day_volume?.[day.str] ?? "")}
                    unit={task.volume_unit}
                    progressLabel={`${task.task_type === "recurring" ? "За неделю" : "Всего"}: ${task.volume_done || 0} из ${task.volume_value}${unit}`}
                    isDone={isWeekTaskDone(task, weekDays)}
                    onSave={saveVolumeEdit}
                    onToggleDone={() => toggleWeekTaskStatus(task)}
                    onClose={() => setVolumeEdit(null)}
                  />
                );
              })()}

              <button
                type="button"
                className="fab-button"
                onClick={openCreateModal}
                title="Добавить задачу"
                aria-label="Добавить задачу"
              >
                <PlusIcon />
              </button>
            </section>

            {isModalOpen && (
              <div className="modal-overlay">
                <ModalDialog
                  aria-labelledby="week-task-form-title"
                  className={
                    "modal" + (form.taskType === "recurring" ? " modal-wide" : "")
                  }
                  onClick={(e) => e.stopPropagation()}
                >
                  <h3 id="week-task-form-title">
                    {editingTask
                      ? "Редактировать задачу недели"
                      : "Новая задача на неделю"}
                  </h3>

                  <form onSubmit={handleSubmit} className="task-modal-form">
                    <label>
                      Название
                      <input
                        type="text"
                        name="name"
                        value={form.name}
                        onChange={handleFormChange}
                        placeholder="Например, Прога Week"
                      />
                    </label>

                    <label>
                      Категория
                      <CategorySelect
                        value={form.category}
                        categories={categories}
                        onChange={(newCategory) =>
                          setForm((prev) => ({ ...prev, category: newCategory }))
                        }
                        onManageClick={() => setIsCategoryManagerOpen(true)}
                        dropUp={true}
                      />
                    </label>

                    <div className="week-task-type-block">
                      <div className="week-task-type-title">Тип задачи</div>

                      <div className="week-task-type-row">
                        <label className="week-task-type-option">
                          <input
                            type="radio"
                            name="taskType"
                            value="normal"
                            checked={form.taskType === "normal"}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                taskType: e.target.value,
                                rangeAnchor: null,
                              }))
                            }
                          />
                          <span>Обычная</span>
                        </label>

                        <label className="week-task-type-option">
                          <input
                            type="radio"
                            name="taskType"
                            value="recurring"
                            checked={form.taskType === "recurring"}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                taskType: e.target.value,
                                rangeAnchor: null,
                              }))
                            }
                          />
                          <span>Повторяющаяся</span>
                        </label>

                        <label className="week-task-type-option">
                          <input
                            type="checkbox"
                            name="isVolume"
                            checked={form.isVolume}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                isVolume: e.target.checked,
                              }))
                            }
                          />
                          <span>Объёмная</span>
                        </label>
                      </div>
                    </div>

                    <div className="week-important-row">
                      <label className="week-checkbox-pretty">
                        <input
                          type="checkbox"
                          name="important"
                          checked={form.important}
                          onChange={handleFormChange}
                        />
                        <span className="week-checkbox-box"></span>
                        <span className="week-checkbox-text">Важно</span>
                      </label>
                    </div>

                    {form.taskType !== "recurring" && (
                      <div className="week-repeat-block week-range-block">
                        <div className="week-repeat-title">
                          Дни выполнения
                        </div>

                        <div className="week-repeat-days week-range-days">
                          {WEEK_DAY_LABELS.map((label, index) => {
                            const start = Number(form.startOffset);
                            const end = Number(form.endOffset);
                            const rangeStart = Math.min(start, end);
                            const rangeEnd = Math.max(start, end);
                            const isSelected =
                              index >= rangeStart && index <= rangeEnd;
                            const isEdge =
                              index === rangeStart || index === rangeEnd;
                            const isAnchor = form.rangeAnchor === index;

                            return (
                              <label
                                key={index}
                                className={
                                  "week-repeat-day week-range-day" +
                                  (isSelected ? " is-selected" : "") +
                                  (isEdge ? " is-edge" : "") +
                                  (isAnchor ? " is-anchor" : "")
                                }
                              >
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => selectNormalRangeDay(index)}
                                />
                                <span>{label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {form.taskType === "recurring" && (
                      <div className="week-repeat-block">
                        <div className="week-repeat-title">
                          Повторять по дням недели
                        </div>

                        <div className="week-repeat-days">
                          {WEEK_DAY_LABELS.map(
                            (label, index) => (
                              <label
                                key={index}
                                className={
                                  "week-repeat-day" +
                                  (form.repeatDays.includes(index)
                                    ? " is-selected"
                                    : "")
                                }
                              >
                                <input
                                  type="checkbox"
                                  checked={form.repeatDays.includes(index)}
                                  onChange={() => toggleRepeatDay(index)}
                                />
                                <span>{label}</span>
                              </label>
                            )
                          )}
                        </div>
                      </div>
                    )}

                    {form.isVolume && (
                      <div className="week-volume-block">
                        <div className="week-repeat-title">
                          {form.taskType === "recurring"
                            ? "Сколько нужно сделать за неделю"
                            : "Сколько нужно сделать за эти дни"}
                        </div>
                        <div className="week-volume-row">
                          <input
                            type="number"
                            min="1"
                            max="1000000"
                            step="1"
                            inputMode="numeric"
                            required
                            aria-label="Объём"
                            value={form.volumeValue}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                volumeValue: e.target.value,
                              }))
                            }
                            placeholder="100"
                          />
                          <input
                            type="text"
                            list="week-volume-units"
                            maxLength={24}
                            aria-label="Единица"
                            value={form.volumeUnit}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                volumeUnit: e.target.value,
                              }))
                            }
                            placeholder="стр., км, мин…"
                          />
                          <datalist id="week-volume-units">
                            {VOLUME_UNIT_SUGGESTIONS.map((unit) => (
                              <option key={unit} value={unit} />
                            ))}
                          </datalist>
                        </div>
                        <p className="week-volume-hint">
                          {form.taskType === "recurring"
                            ? "В плане дня отмечай, сколько сделал. Каждую неделю счёт начинается заново."
                            : "В плане дня отмечай, сколько сделал. Задача закроется сама, когда наберётся весь объём."}
                        </p>
                      </div>
                    )}

                    {!form.isVolume && (
                    <div className="subtasks-form-block">
                      <div className="subtasks-form-title">Подзадачи</div>

                      <div className="subtasks-form-input-row">
                        <input
                          type="text"
                          placeholder="Новая подзадача"
                          value={newSubtaskTitle}
                          onChange={(e) => setNewSubtaskTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              addSubtaskToForm(e);
                            }
                          }}
                        />

                        <button
                          type="button"
                          aria-label="Добавить подзадачу"
                          onClick={(e) => addSubtaskToForm(e)}
                        >
                          +
                        </button>
                      </div>

                      {form.subtasks.length > 0 && (
                        <ul className="subtasks-form-list">
                          {form.subtasks.map((s) => (
                            <li key={s.id}>
                              <span className="subtasks-form-text">
                                {s.title}
                              </span>
                              <button
                                type="button"
                                className="subtasks-form-remove"
                                aria-label={`Удалить подзадачу ${s.title}`}
                                onClick={() => removeSubtaskFromForm(s.id)}
                              >
                                ×
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    )}

                    {errorNotice}

                    <div className="modal-buttons">
                      <button
                        type="submit"
                        className="week-add-btn"
                        disabled={isSaving}
                      >
                        {isSaving ? "Сохраняю…" : "Сохранить"}
                      </button>

                      <button
                        type="button"
                        className="modal-cancel-btn"
                        onClick={closeModal}
                      >
                        Отмена
                      </button>
                    </div>
                  </form>
                </ModalDialog>
              </div>
            )}

            {isSaveTemplateOpen && (
              <div className="modal-overlay" onClick={closeSaveTemplateModal}>
                <ModalDialog aria-labelledby="week-save-template-title" className="modal" onClick={(e) => e.stopPropagation()}>
                  <h3 id="week-save-template-title">Новый шаблон недели</h3>

                  <div className="template-name-row">
                    <span className="template-name-label">Название:</span>
                    <input
                      type="text"
                      className="template-name-input"
                      aria-label="Название шаблона"
                      placeholder="Например, Учёба + спорт + дом"
                      value={templateName}
                      onChange={(e) => setTemplateName(e.target.value)}
                    />
                  </div>

                  <div className="save-template-field">
                    <span className="template-name-label">Цвет:</span>
                    <div className="category-color-palette week-tpl-edit-palette" role="group" aria-label="Цвет шаблона">
                      {TEMPLATE_COLORS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          className={
                            "category-color-swatch" +
                            (templateColor === color
                              ? " category-color-swatch--active"
                              : "")
                          }
                          style={{ "--swatch-color": color }}
                          onClick={() => setTemplateColor(color)}
                          title={color}
                          aria-label={`Цвет ${color}`}
                          aria-pressed={templateColor === color}
                        />
                      ))}
                    </div>
                  </div>

                  {errorNotice}

                  <div className="modal-buttons">
                    <button
                      type="button"
                      className="week-add-btn"
                      onClick={saveWeekTemplateHandler}
                      disabled={isSaving}
                    >
                      Сохранить
                    </button>

                    <button
                      type="button"
                      className="modal-cancel-btn"
                      onClick={closeSaveTemplateModal}
                    >
                      Отмена
                    </button>
                  </div>
                </ModalDialog>
              </div>
            )}

            {isApplyTemplateOpen && (
              <div
                className="modal-overlay"
                onClick={closeApplyTemplateModal}
              >
                <ModalDialog aria-labelledby="week-templates-title" className="modal apply-template-modal" onClick={(e) => e.stopPropagation()}>
                  <div className="ui-modal-heading"><h3 id="week-templates-title">Шаблоны недели</h3><button type="button" className="secondary-btn" onClick={closeApplyTemplateModal}>Закрыть</button></div>

                  {errorNotice}

                  <ul className="templates-list">
                    {templates.map((tpl) => (
                      <li key={tpl.id} className="template-item">
                        <div className="template-info">
                          <div className="template-title-row">
                            <span className="template-color-dot" style={{ backgroundColor: tpl.color }} />
                            <span className="template-name">{tpl.name}</span>
                          </div>
                          <TemplatePreview template={tpl} />
                        </div>

                        <div className="template-actions">
                          <button
                            type="button"
                            className="primary-btn"
                            disabled={isSaving}
                            onClick={() => applyWeekTemplateHandler(tpl.id)}
                          >
                            Применить
                          </button>

                          <button
                            type="button"
                            className="template-edit-btn"
                            aria-label={`Редактировать шаблон ${tpl.name}`}
                            title="Редактировать шаблон в режиме плана"
                            onClick={() => enterTemplateEdit(tpl)}
                          >
                            ✎
                          </button>

                          <button
                            type="button"
                            className="template-delete-btn"
                            aria-label={`Удалить шаблон ${tpl.name}`}
                            onClick={() => deleteWeekTemplateHandler(tpl)}
                          >
                            ×
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>

                  {templates.length === 0 && !actionError && (
                    <div className="day-task-empty">
                      Сохрани шаблон недели и используй его для похожих планов
                    </div>
                  )}
                </ModalDialog>
              </div>
            )}

            {isCategoryManagerOpen && (
              <CategoryManagerModal
                categories={categories}
                onClose={() => setIsCategoryManagerOpen(false)}
                onCategoriesChanged={reloadCategories}
              />
            )}

            {isScheduleOpen && (
              <WeekScheduleModal
                weekStart={formatLocalDate(weekStart)}
                onClose={() => setIsScheduleOpen(false)}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

export default WeekPlannerPage;
