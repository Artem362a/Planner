import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  fetchDayTasks,
  createDayTask,
  updateDayTask,
  deleteDayTask,
  fetchDayTemplates,
  createDayTemplate,
  applyDayTemplate,
  reorderDayTasks,
  fetchDaySettings,
  saveDaySettings,
  deleteDayTemplate,
  fetchCategories,
  fetchWeekImportCandidates,
  importWeekTasksToDay,
  updateDayTemplate,
  logDayTaskVolume,
} from "../../../api/tasks";
import { VolumeLogControl } from "../VolumeProgress";
import TemplatePreview from "../TemplatePreview";
import TemplateColorPicker from "../TemplateColorPicker";
import PrioritySelect from "../../forms/PrioritySelect";
import CategorySelect from "../../forms/CategorySelect";
import DurationInput from "../../forms/DurationInput";
import ModalDialog from "../../ModalDialog";
import CategoryManagerModal from "../../categories/CategoryManagerModal";
import { CategoryIcon, PlusIcon, DisclosureIcon } from "../../icons";
import {
  addMinutesToTime,
  clockAndDayOffsetToMinutes,
  formatPlanTime,
  splitExtendedMinutes,
  splitExtendedTime,
  timeStringToMinutes,
} from "../../../utils/time";
import { moveTaskGroup } from "../../../utils/dayTaskDrag";

import DayGoalsPanel from "../../goals/DayGoalsPanel";
import DailySuccessesButton from "./DailySuccessesButton";
import DayNotes from "./DayNotes";
import DayStartInput from "./DayStartInput";
import { errorText } from "../errorText";
import ErrorNotice from "./ErrorNotice";
import { useTaskChanges, withSubtaskDone } from "./useTaskChanges";

const PRIORITIES = [
  { value: "high", label: "Важный" },
  { value: "medium", label: "Обычный" },
];

const LESSON_TYPE_LABELS = {
  lecture: "Лекция",
  practice: "Практика",
  lab: "Лабораторная",
  other: "Занятие",
};

function LessonTypeBadge({ type }) {
  if (!type) return null;
  return (
    <span className={`day-lesson-type day-lesson-type--${type}`}>
      {LESSON_TYPE_LABELS[type] || LESSON_TYPE_LABELS.other}
    </span>
  );
}

const TEMPLATE_COLORS = [
  "#9B7BE8", "#7C67D8", "#5A6FD1", "#6F8EDB", "#7EA7F2", "#4FA3E0",
  "#67C5D8", "#48B8B0", "#5FD6C0", "#3FAE8C", "#72C99F", "#63B85E",
  "#8BCB6F", "#A0B455", "#B9C86A", "#D5C65F", "#E5B84E", "#F0B36A",
  "#E68A4F", "#E99A6D", "#E06A5E", "#F1848E", "#C95576", "#E36F9E",
  "#D985C7", "#B064C9", "#B97AD6", "#A6A2D8", "#7E88A8", "#95A0BF",
];

// Dark timeline blocks use opaque surfaces; category color stays on edges and icons.
function isDarkTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark";
}

function hexToRgba(hex, alpha = 0.14) {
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

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addLocalDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function formatFollowingDayLabel(date) {
  return addLocalDays(date, 1).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
  });
}

function calendarDayDiff(fromDate, toDate) {
  const fromUtc = Date.UTC(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const toUtc = Date.UTC(toDate.getFullYear(), toDate.getMonth(), toDate.getDate());
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

function formatTimelineBoundary(date, dayOffset) {
  const label = addLocalDays(date, dayOffset).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
  });
  return dayOffset === 1
    ? `Следующий день — ${label}`
    : `+${dayOffset} дня — ${label}`;
}

function formatShortWeekdayDate(dateStr) {
  const d = new Date(dateStr);

  return d.toLocaleDateString("ru-RU", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
  });
}

function formatImportCandidateDate(item) {
  if (!item.start_date || !item.end_date) {
    return formatShortWeekdayDate(item.import_day);
  }

  if (item.start_date === item.end_date) {
    return formatShortWeekdayDate(item.start_date);
  }

  return `${formatShortWeekdayDate(item.start_date)} – ${formatShortWeekdayDate(
    item.end_date
  )}`;
}

function minutesToDurationString(minutes) {
  if (minutes == null || Number.isNaN(Number(minutes))) return "";
  const total = Math.max(0, Number(minutes));
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function durationStringToMinutes(value) {
  if (!value || !value.trim()) return null;

  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (minutes < 0 || minutes > 59) return null;

  return hours * 60 + minutes;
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

function BellIcon({ size = 16, strokeWidth = 2, className }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

export default function DayPlanFull({ selectedDate, onTemplateModeChange, user }) {
  // Дефолт «напомнить за N минут» из настроек аккаунта.
  const defaultRemindLead = user?.task_reminder_lead_min ?? 10;
  // Строки с сервера; на экран идут tasks — с правками, которые ещё сохраняются.
  const [taskRows, setTasks] = useState([]);
  const { tasks, change: changeTask, enqueue } = useTaskChanges(taskRows, setTasks);
  // Загрузились ли задачи того, что на экране: до этого день нельзя назвать пустым.
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [tasksLoadFailed, setTasksLoadFailed] = useState(false);
  const [viewMode, setViewMode] = useState("timeline");
  // Режим «🔔»: на задачах с временем показываются свичи напоминаний.
  const [remindMode, setRemindMode] = useState(false);
  const [expandedTimelineGroupId, setExpandedTimelineGroupId] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState(null);
  const [draggedTaskIds, setDraggedTaskIds] = useState([]);
  const [selectedTaskIds, setSelectedTaskIds] = useState([]);
  const selectionMode = selectedTaskIds.length > 0;
  const [isTrashActive, setIsTrashActive] = useState(false);
  const [bulkActionError, setBulkActionError] = useState("");
  const dragIndexRef = useRef(null);
  const draggedTaskIdRef = useRef(null);
  const draggedTaskIdsRef = useRef([]);
  const dragOrderRef = useRef(null);
  const trashActiveRef = useRef(false);
  const droppedOnTrashRef = useRef(false);
  // День или шаблон (viewRef), из которого сейчас удаляются задачи.
  const bulkDeleteViewRef = useRef(null);
  const dragHoverTimerRef = useRef(null);
  const dragHoverTargetRef = useRef(null);
  const [savedDayStart, setSavedDayStart] = useState("06:00");
  // Введённое, но ещё не сохранённое начало дня; в режиме шаблона — начало дня шаблона.
  const [dayStartEdit, setDayStartEdit] = useState(null);
  const dayStartTime = dayStartEdit ?? savedDayStart;
  const dayStartSaveRef = useRef(Promise.resolve());
  const [nextDayTasks, setNextDayTasks] = useState([]);
  const [nextDayStartTime, setNextDayStartTime] = useState("06:00");

  const [editingTaskId, setEditingTaskId] = useState(null);
  const [expandedTaskId, setExpandedTaskId] = useState(null);
  const [insertBeforeId, setInsertBeforeId] = useState(null);

  const [form, setForm] = useState({
    title: "",
    duration: "",
    priority: "medium",
    category: "home",
    subtasks: [],
    start_time: "",
    start_day_offset: 0,
    end_time: "",
    remind: false,
    remind_lead: 10,
  });

  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [inlineSubtaskTitles, setInlineSubtaskTitles] = useState({});

  const [categories, setCategories] = useState({});
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState(false);

  const [isSaveTemplateOpen, setIsSaveTemplateOpen] = useState(false);
  const [isApplyTemplateOpen, setIsApplyTemplateOpen] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [templateName, setTemplateName] = useState("");
  const [templateColor, setTemplateColor] = useState("#9B7BE8");
  const [, setEditingTemplateId] = useState(null);
  const [editingTemplateName, setEditingTemplateName] = useState("");
  const [editingTemplateColor, setEditingTemplateColor] = useState("#9B7BE8");
  const [applyTemplateError, setApplyTemplateError] = useState("");
  const [saveTemplateError, setSaveTemplateError] = useState("");
  const [isTemplateSaving, setIsTemplateSaving] = useState(false);
  // Подтверждение, когда применение шаблона уводит расписание за полночь.
  const [templateOverflowConfirm, setTemplateOverflowConfirm] = useState(null);

  // Режим редактирования шаблона прямо в интерфейсе плана дня.
  const [editingTemplate, setEditingTemplate] = useState(null);
  const isTemplateMode = !!editingTemplate;
  // Сохранять ли начало дня в шаблон (галочка в режиме редактирования).
  const [templateSaveDayStart, setTemplateSaveDayStart] = useState(false);
  // Счётчик синтетических id для локальных задач шаблона (отрицательные, чтобы
  // не пересекаться с серверными).
  const templateTaskIdRef = useRef(-1);

  const [hoveredTaskId, setHoveredTaskId] = useState(null);
  const [hoverInsertSide, setHoverInsertSide] = useState(null);

  const [isImportWeekOpen, setIsImportWeekOpen] = useState(false);
  const [weekImportCandidates, setWeekImportCandidates] = useState([]);
  const [selectedImportItems, setSelectedImportItems] = useState([]);
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [timelineSubtaskTaskId, setTimelineSubtaskTaskId] = useState(null);

  const [conflictState, setConflictState] = useState(null);
  // Подтверждённый сдвиг, который не сохранился после создания задачи: { task, start, dayOffset }.
  const [unsavedShift, setUnsavedShift] = useState(null);
  const [formError, setFormError] = useState(null);
  const [timeMode, setTimeMode] = useState("duration");
  // Защита от двойного сабмита: при плохом соединении пользователь жмёт
  // «Добавить» несколько раз и создаёт дубликаты задач.
  const [isSaving, setIsSaving] = useState(false);
  // Тик раз в минуту — двигает линию «сейчас» на таймлайне без перезагрузки.
  const [currentTime, setCurrentTime] = useState(() => new Date());

  useEffect(() => {
    const timerId = window.setInterval(() => {
      setCurrentTime(new Date());
    }, 60_000);
    return () => window.clearInterval(timerId);
  }, []);

  const dayString = formatLocalDate(selectedDate);
  const nextDayString = formatLocalDate(addLocalDays(selectedDate, 1));
  const selectedTaskIdSet = useMemo(() => new Set(selectedTaskIds), [selectedTaskIds]);

  const taskItemRefs = useRef(new Map());
  const previousTaskRectsRef = useRef(new Map());
  const previousTaskOrderRef = useRef([]);

  const setTaskItemRef = (taskId) => (el) => {
    if (el) {
      taskItemRefs.current.set(taskId, el);
    } else {
      taskItemRefs.current.delete(taskId);
    }
  };

  useEffect(() => {
    fetchCategories()
      .then((items) => {
        setCategories(categoriesArrayToMap(items));
      })
      .catch(console.error);
  }, []);

  // Что сейчас на экране: день или шаблон (day: null). Объект меняется при каждом
  // переключении, поэтому ответ, начатый до него, узнаётся по старому объекту.
  const viewRef = useRef({ day: null });
  const tasksRequestRef = useRef(0);
  // Пока открыт редактор или идёт перетаскивание, день не перезагружаем, но
  // запоминаем, что пропустили обновление, и догоняем его после.
  const holdRefresh =
    isModalOpen || conflictState !== null || isSaving || dragIndex !== null;
  const missedRefreshRef = useRef(false);

  useLayoutEffect(() => {
    viewRef.current = { day: isTemplateMode ? null : dayString };
    return () => { viewRef.current = { day: null }; };
  }, [dayString, isTemplateMode]);

  const watchView = () => {
    const view = viewRef.current;
    return () => viewRef.current === view;
  };

  const loadTasks = useCallback(async () => {
    const view = viewRef.current;
    if (view.day !== dayString) return;
    missedRefreshRef.current = false;
    tasksRequestRef.current += 1;
    const request = tasksRequestRef.current;
    const isCurrent = () => viewRef.current === view && tasksRequestRef.current === request;
    try {
      const items = await fetchDayTasks(dayString);
      if (!isCurrent()) return;
      setTasks(items);
      setTasksLoaded(true);
      setTasksLoadFailed(false);
    } catch (err) {
      console.error(err);
      if (isCurrent()) setTasksLoadFailed(true);
    }
  }, [dayString]);

  const loadDayStart = useCallback(async () => {
    const view = viewRef.current;
    if (view.day !== dayString) return;
    let saves;
    let data;
    do {
      // Недавний ввод мог ещё не дойти до сервера — иначе получим старое время.
      // Если время сохранили во время загрузки, ответ устарел: читаем заново.
      saves = dayStartSaveRef.current;
      await saves;
      data = await fetchDaySettings(dayString);
    } while (viewRef.current === view && dayStartSaveRef.current !== saves);
    if (viewRef.current === view) setSavedDayStart(data?.start_time || "06:00");
  }, [dayString]);

  useEffect(() => {
    if (isTemplateMode) return; // в режиме шаблона задачи засеяны локально
    previousTaskRectsRef.current = new Map();
    previousTaskOrderRef.current = [];
    setTasks([]);
    setTasksLoaded(false);
    setTasksLoadFailed(false);
    setDayStartEdit(null);
    const view = viewRef.current;
    loadTasks();
    loadDayStart().catch((err) => {
      console.error(err);
      if (viewRef.current === view) setSavedDayStart("06:00");
    });
  }, [loadTasks, loadDayStart, isTemplateMode]);

  useEffect(() => {
    setSelectedTaskIds([]);
    setBulkActionError("");
  }, [dayString, isTemplateMode]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === "Escape") setSelectedTaskIds([]);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const refreshTasks = useCallback(() => {
    if (holdRefresh || bulkDeleteViewRef.current === viewRef.current) missedRefreshRef.current = true;
    else loadTasks();
  }, [holdRefresh, loadTasks]);

  useEffect(() => {
    if (!holdRefresh && missedRefreshRef.current) loadTasks();
  }, [holdRefresh, loadTasks]);

  // Вернулись на вкладку — подтягиваем свежие задачи (могли добавиться,
  // например, через Telegram-бота). Не дёргаем во время редактирования.
  useEffect(() => {
    if (isTemplateMode) return;

    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      refreshTasks();
      setCurrentTime(new Date());
    };

    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshTasks, isTemplateMode]);

  // Задачи изменились в другом месте (модалка «Незакрытые»: перенос/игнор) —
  // подтягиваем свежий день, чтобы таймлайн не остался со старыми задачами.
  useEffect(() => {
    if (isTemplateMode) return;

    window.addEventListener("day-tasks-changed", refreshTasks);
    return () => window.removeEventListener("day-tasks-changed", refreshTasks);
  }, [refreshTasks, isTemplateMode]);

  useLayoutEffect(() => {
    const currentOrder = tasks.map((t) => t.id);
    const prevOrder = previousTaskOrderRef.current;
    const orderChanged =
      prevOrder.length === currentOrder.length &&
      prevOrder.some((id, i) => id !== currentOrder[i]);

    const newRects = new Map();
    taskItemRefs.current.forEach((el, id) => {
      newRects.set(id, el.getBoundingClientRect());
    });

    if (orderChanged) {
      const movingTaskIds = new Set(draggedTaskIdsRef.current);

      newRects.forEach((nextRect, id) => {
        if (movingTaskIds.has(id)) return;

        const prevRect = previousTaskRectsRef.current.get(id);
        if (!prevRect) return;

        const dy = prevRect.top - nextRect.top;
        if (Math.abs(dy) < 1) return;

        const el = taskItemRefs.current.get(id);
        if (!el) return;

        el.animate(
          [
            { transform: `translateY(${dy}px)` },
            { transform: "translateY(0)" },
          ],
          {
            duration: 180,
            easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
          }
        );
      });
    }

    previousTaskRectsRef.current = newRects;
    previousTaskOrderRef.current = currentOrder;
  }, [tasks, dragIndex]);

  useEffect(() => {
    if (isTemplateMode) return;
    let active = true;
    Promise.all([fetchDayTasks(nextDayString), fetchDaySettings(nextDayString)])
      .then(([nextTasks, nextSettings]) => {
        if (!active) return;
        setNextDayTasks(nextTasks || []);
        setNextDayStartTime(nextSettings?.start_time || "06:00");
      })
      .catch((error) => {
        console.error(error);
        if (!active) return;
        setNextDayTasks([]);
        setNextDayStartTime("06:00");
      });
    return () => { active = false; };
  }, [nextDayString, isTemplateMode]);

  // ===== Режим редактирования шаблона: вход/выход/сохранение + локальные CRUD =====
  const mapTemplateTaskToDay = (t, i) => ({
    id: templateTaskIdRef.current--,
    title: t.title || "",
    start_time: t.start_time || null,
    start_day_offset: Number(t.start_day_offset) || 0,
    duration_min: t.duration_min ?? null,
    priority: t.priority || "medium",
    category: t.category ?? null,
    subtasks: Array.isArray(t.subtasks) ? t.subtasks : [],
    status: 0,
    order_index: i,
  });

  const enterTemplateEdit = (tpl) => {
    templateTaskIdRef.current = -1;
    viewRef.current = { day: null };
    setEditingTemplate(tpl);
    setEditingTemplateName(tpl.name || "");
    setEditingTemplateColor(tpl.color || TEMPLATE_COLORS[0]);
    setTasks((tpl.tasks || []).map(mapTemplateTaskToDay));
    setTasksLoaded(true);
    setTasksLoadFailed(false);
    setViewMode("list");
    setIsApplyTemplateOpen(false);
    setExpandedTaskId(null);
    setDayStartEdit(tpl.day_start || "06:00");
    setTemplateSaveDayStart(!!tpl.day_start);
    onTemplateModeChange?.(tpl);
  };

  // Запросы идут по очереди, чтобы на сервере осталось последнее введённое время.
  const saveDayStart = (value) => {
    // Не watchView: при смене дня несохранённое время досылается уже после переключения.
    const isShown = () => viewRef.current.day === dayString;
    const clearEdit = () => setDayStartEdit((prev) => (prev === value ? null : prev));
    dayStartSaveRef.current = dayStartSaveRef.current
      .then(() => saveDaySettings(dayString, value))
      .then(() => {
        if (!isShown()) return;
        setSavedDayStart(value);
        clearEdit();
      })
      .catch((err) => {
        console.error(err);
        setBulkActionError(errorText(err, "Не удалось сохранить начало дня."));
        if (isShown()) clearEdit();
      });
  };

  const unfinishedCount = tasks.filter((t) => Number(t.status) !== 1).length;

  // Реальный день после выхода загружают эффекты, зависящие от isTemplateMode.
  const exitTemplateEdit = () => {
    setEditingTemplate(null);
    onTemplateModeChange?.(null);
  };

  const saveTemplateEdit = async () => {
    if (!editingTemplate || isTemplateSaving) return;
    const cleaned = tasks.map((t) => ({
      title: t.title || "",
      start_time: t.start_time ? t.start_time.slice(0, 5) : null,
      start_day_offset: Number(t.start_day_offset) || 0,
      duration_min: t.duration_min ?? null,
      priority: t.priority || "medium",
      category: t.category ?? null,
      subtasks: Array.isArray(t.subtasks) ? t.subtasks : [],
    }));
    const name = editingTemplateName.trim();
    if (!name) return;
    const isSameView = watchView();
    setBulkActionError("");
    setIsTemplateSaving(true);
    try {
      const updated = await updateDayTemplate(editingTemplate.id, {
        name,
        color: editingTemplateColor,
        tasks: cleaned,
        // Пустая строка очищает day_start на бэке — шаблон перестаёт
        // трогать начало дня при импорте.
        day_start:
          templateSaveDayStart && dayStartTime ? dayStartTime.slice(0, 5) : "",
      });
      setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      if (isSameView()) exitTemplateEdit();
    } catch (e) {
      console.error(e);
      setBulkActionError(errorText(e, "Не удалось сохранить шаблон."));
    } finally {
      setIsTemplateSaving(false);
    }
  };

  // CRUD, ветвящиеся по режиму: в шаблоне работаем с локальным массивом.
  const persistCreate = async (body) => {
    if (!isTemplateMode) return await createDayTask(dayString, body);
    return {
      id: templateTaskIdRef.current--,
      status: 0,
      order_index: tasks.length,
      subtasks: [],
      ...body,
    };
  };
  const persistUpdate = async (id, body) => {
    if (!isTemplateMode) return await updateDayTask(dayString, id, body);
    const existing = tasks.find((t) => t.id === id) || {};
    return { ...existing, ...body, id };
  };
  const persistDelete = async (id) => {
    if (!isTemplateMode) return await enqueue(id, () => deleteDayTask(dayString, id));
    return { ok: true };
  };
  const persistReorder = async (ids) => {
    if (!isTemplateMode) return await reorderDayTasks(dayString, ids);
    return { ok: true };
  };

  const upcomingImportCandidates = useMemo(
  () => weekImportCandidates.filter((item) => !item.is_overdue),
  [weekImportCandidates]
);

const overdueImportCandidates = useMemo(
  () => weekImportCandidates.filter((item) => item.is_overdue),
  [weekImportCandidates]
);

  const tasksWithComputedTime = useMemo(() => {
    let offset = 0;
    // Максимальный конец среди всех предыдущих задач — по нему ловим наложения,
    // когда задача с фиксированным временем стартует раньше, чем что-то уже идёт.
    let maxPrevEndMin = null;
    const dayStartMinutes = timeStringToMinutes(dayStartTime);

    return tasks.map((t) => {
      const duration = t.duration_min || 0;

      if (t.start_time) {
        offset =
          clockAndDayOffsetToMinutes(t.start_time, t.start_day_offset) -
          dayStartMinutes;
      }

      const start = addMinutesToTime(dayStartTime, offset);
      const end = addMinutesToTime(start, duration);
      const timelineStart = dayStartMinutes + offset;
      const timelineEnd = timelineStart + duration;

      // Конфликт: фиксированная задача начинается раньше, чем закончилась
      // предыдущая (например, после смены начала дня якорь «уехал» внутрь
      // соседней задачи). Время не трогаем — только помечаем.
      const hasTimeConflict =
        !!t.start_time &&
        maxPrevEndMin !== null &&
        timelineStart < maxPrevEndMin;

      const result = {
        ...t,
        computed_start_time: start,
        computed_end_time: end,
        timeline_start_min: timelineStart,
        timeline_end_min: timelineEnd,
        has_time_conflict: hasTimeConflict,
      };

      offset += duration;
      maxPrevEndMin =
        maxPrevEndMin === null ? timelineEnd : Math.max(maxPrevEndMin, timelineEnd);
      return result;
    });
  }, [tasks, dayStartTime]);

  const nextDayTasksWithComputedTime = useMemo(() => {
    let cursor = 1440 + timeStringToMinutes(nextDayStartTime);
    return nextDayTasks.map((task) => {
      const duration = Number(task.duration_min) || 0;
      if (task.start_time) {
        cursor =
          1440 +
          clockAndDayOffsetToMinutes(task.start_time, task.start_day_offset);
      }
      const result = {
        ...task,
        timeline_start_min: cursor,
        timeline_end_min: cursor + duration,
      };
      cursor += duration;
      return result;
    });
  }, [nextDayTasks, nextDayStartTime]);

  const formTimePreview = useMemo(() => {
    let duration = null;
    let start = null;

    if (timeMode === "range") {
      if (!form.start_time || !form.end_time) return null;
      start = clockAndDayOffsetToMinutes(
        form.start_time,
        form.start_day_offset
      );
      let end =
        (Number(form.start_day_offset) || 0) * 1440 +
        timeStringToMinutes(form.end_time);
      if (end <= start) end += 1440;
      duration = end - start;
    } else {
      duration = durationStringToMinutes(form.duration);
      if (duration === null) return null;

      if (editingTaskId !== null) {
        start =
          tasksWithComputedTime.find((task) => task.id === editingTaskId)
            ?.timeline_start_min ?? timeStringToMinutes(dayStartTime);
      } else if (insertBeforeId !== null) {
        const index = tasksWithComputedTime.findIndex(
          (task) => task.id === insertBeforeId
        );
        start =
          index <= 0
            ? timeStringToMinutes(dayStartTime)
            : tasksWithComputedTime[index - 1].timeline_end_min;
      } else {
        start =
          tasksWithComputedTime[tasksWithComputedTime.length - 1]
            ?.timeline_end_min ?? timeStringToMinutes(dayStartTime);
      }
    }

    const end = start + duration;
    const nextDayConflicts = nextDayTasksWithComputedTime.filter(
      (task) => start < task.timeline_end_min && task.timeline_start_min < end
    );

    return {
      start,
      end,
      duration,
      crossesMidnight: start >= 1440 || end > 1440,
      exceedsLimit: end > timeStringToMinutes(dayStartTime) + 48 * 60,
      nextDayConflicts,
    };
  }, [
    dayStartTime,
    editingTaskId,
    form.duration,
    form.end_time,
    form.start_day_offset,
    form.start_time,
    insertBeforeId,
    nextDayTasksWithComputedTime,
    tasksWithComputedTime,
    timeMode,
  ]);

  const timelineHours = useMemo(() => {
    const dayStartMinutes = timeStringToMinutes(dayStartTime);
    // Start hour labels at the first full hour at or after dayStart — no empty pre-day space
    const start = Math.ceil(dayStartMinutes / 60) * 60;
    const lastEnd = tasksWithComputedTime.reduce(
      (max, task) => Math.max(max, task.timeline_end_min || dayStartMinutes),
      dayStartMinutes
    );
    const end = Math.max(23 * 60, Math.ceil(lastEnd / 60) * 60);
    const hours = [];

    for (let minute = start; minute <= end; minute += 60) {
      hours.push(minute);
    }

    return hours;
  }, [dayStartTime, tasksWithComputedTime]);

  const timelineStartMinute = timeStringToMinutes(dayStartTime);
  const timelineEndMinute =
    timelineHours[timelineHours.length - 1] || timelineStartMinute + 60;
  const timelineDayBoundaries = useMemo(() => {
    const result = [];
    const firstBoundary = Math.ceil((timelineStartMinute + 1) / 1440) * 1440;
    for (let minute = firstBoundary; minute <= timelineEndMinute; minute += 1440) {
      result.push({ minute, dayOffset: Math.floor(minute / 1440) });
    }
    return result;
  }, [timelineStartMinute, timelineEndMinute]);
  const timelineHourHeight = 88;
  const timelineMinTaskHeight = 48;
  const timelineSmallTaskMinutes = 20;
  const timelineStandaloneSmallGroupSize = 3;
  const timelineSmallGroupBaseHeight = 60;
  const timelineSmallGroupRowHeight = 30;
  const timelineSmallGroupExpandedPadding = 34;
  const timelineSmallGroupMaxListHeight = 260;
  const timelineMaxAttachGapMin = 30;
  const getSmallGroupId = (run) => `small-${run[0].id}-${run[run.length - 1].id}`;
  const getSmallGroupHeight = React.useCallback((run) => {
    const id = getSmallGroupId(run);

    if (expandedTimelineGroupId !== id) {
      return timelineSmallGroupBaseHeight;
    }

    return (
      timelineSmallGroupBaseHeight +
      Math.min(
        timelineSmallGroupMaxListHeight,
        timelineSmallGroupExpandedPadding + run.length * timelineSmallGroupRowHeight
      )
    );
  }, [expandedTimelineGroupId, timelineSmallGroupBaseHeight, timelineSmallGroupMaxListHeight, timelineSmallGroupExpandedPadding, timelineSmallGroupRowHeight]);
  const timelinePxPerMinute = timelineHourHeight / 60;

  const timelineScale = useMemo(() => {
    const points = [{ minute: timelineStartMinute, y: 0 }];
    let currentMinute = timelineStartMinute;
    let currentY = 0;

    const pushPoint = (minute, y) => {
      const last = points[points.length - 1];

      if (last && last.minute === minute) {
        last.y = Math.max(last.y, y);
        return;
      }

      points.push({ minute, y });
    };

    const isSmallTask = (task) =>
      (task.duration_min || 0) <= timelineSmallTaskMinutes;

    for (let index = 0; index < tasksWithComputedTime.length; index += 1) {
      const task = tasksWithComputedTime[index];
      const start = task.timeline_start_min;

      if (isSmallTask(task)) {
        const run = [task];
        let cursor = index + 1;

        while (
          cursor < tasksWithComputedTime.length &&
          isSmallTask(tasksWithComputedTime[cursor])
        ) {
          run.push(tasksWithComputedTime[cursor]);
          cursor += 1;
        }

        if (run.length >= timelineStandaloneSmallGroupSize) {
          const groupEnd = Math.max(
            run[run.length - 1].timeline_end_min,
            start + 1
          );

          if (start > currentMinute) {
            currentY += (start - currentMinute) * timelinePxPerMinute;
            currentMinute = start;
            pushPoint(currentMinute, currentY);
          }

          currentY += getSmallGroupHeight(run);
          currentMinute = groupEnd;
          pushPoint(currentMinute, currentY);
          index = cursor - 1;
          continue;
        }
      }

      const end = Math.max(task.timeline_end_min, start + 1);

      if (start > currentMinute) {
        currentY += (start - currentMinute) * timelinePxPerMinute;
        currentMinute = start;
        pushPoint(currentMinute, currentY);
      }

      const naturalHeight = (end - start) * timelinePxPerMinute;
      const visualHeight = Math.max(naturalHeight, timelineMinTaskHeight);
      currentY += visualHeight;
      currentMinute = end;
      pushPoint(currentMinute, currentY);
    }

    if (timelineEndMinute > currentMinute) {
      currentY += (timelineEndMinute - currentMinute) * timelinePxPerMinute;
      currentMinute = timelineEndMinute;
      pushPoint(currentMinute, currentY);
    }

    return {
      points,
      height: Math.max(timelineHourHeight, currentY),
    };
  }, [
    getSmallGroupHeight,
    tasksWithComputedTime,
    timelineStartMinute,
    timelineEndMinute,
    timelinePxPerMinute,
    timelineMinTaskHeight,
    timelineHourHeight,
    timelineSmallTaskMinutes,
    timelineStandaloneSmallGroupSize,
  ]);

  const timelineHeight = timelineScale.height;
  const minuteToTimelineY = React.useCallback((minute) => {
    const points = timelineScale.points;

    if (minute <= points[0].minute) return points[0].y;

    for (let index = 1; index < points.length; index += 1) {
      const prev = points[index - 1];
      const next = points[index];

      if (minute <= next.minute) {
        const duration = Math.max(1, next.minute - prev.minute);
        const progress = (minute - prev.minute) / duration;
        return prev.y + (next.y - prev.y) * progress;
      }
    }

    return points[points.length - 1].y;
  }, [timelineScale]);

  // Линия «сейчас» на таймлайне: только для сегодняшнего дня и только когда
  // текущее время попадает в диапазон таймлайна.
  const timelineNowMarker = (() => {
    if (isTemplateMode) return null;
    const realDayOffset = calendarDayDiff(selectedDate, currentTime);
    const nowMinute =
      realDayOffset * 1440 + currentTime.getHours() * 60 + currentTime.getMinutes();
    if (nowMinute < timelineStartMinute || nowMinute > timelineEndMinute) {
      return null;
    }

    const top = Math.min(timelineHeight, Math.max(0, minuteToTimelineY(nowMinute)));
    return {
      top,
      label: currentTime.toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      }),
    };
  })();

  const timelineTaskLayouts = useMemo(() => {
    const result = [];
    const pendingBefore = new Map();

    const isSmallTask = (task) =>
      (task.duration_min || 0) <= timelineSmallTaskMinutes;

    const makeSmallGroup = (run) => ({
      type: "attached-group",
      id: getSmallGroupId(run),
      tasks: run,
      title: "Небольшие задачи",
      computed_start_time: run[0].computed_start_time,
      computed_end_time: run[run.length - 1].computed_end_time,
      timeline_start_min: run[0].timeline_start_min,
      timeline_end_min: run[run.length - 1].timeline_end_min,
    });

    const getStart = (item) => item.timeline_start_min;
    const getEnd = (item) => item.timeline_end_min;

    const buildTaskLayout = (task, before = [], after = []) => {
      const start = Math.min(
        task.timeline_start_min,
        ...before.map(getStart),
        ...after.map(getStart)
      );
      const end = Math.max(
        task.timeline_end_min,
        ...before.map(getEnd),
        ...after.map(getEnd)
      );
      const naturalHeight = minuteToTimelineY(end) - minuteToTimelineY(start);

      return {
        type: "task",
        task,
        before,
        after,
        top: minuteToTimelineY(start),
        height: Math.max(
          naturalHeight,
          timelineMinTaskHeight + (before.length + after.length) * 24
        ),
      };
    };

    for (let index = 0; index < tasksWithComputedTime.length; index += 1) {
      const task = tasksWithComputedTime[index];

      if (!isSmallTask(task)) {
        result.push(buildTaskLayout(task, pendingBefore.get(task.id) || []));
        pendingBefore.delete(task.id);
        continue;
      }

      const run = [task];
      let cursor = index + 1;

      while (
        cursor < tasksWithComputedTime.length &&
        isSmallTask(tasksWithComputedTime[cursor])
      ) {
        run.push(tasksWithComputedTime[cursor]);
        cursor += 1;
      }

      const nextTask = tasksWithComputedTime[cursor];
      const previousLayout = result[result.length - 1];

      if (run.length === 1) {
        const gapToNext = nextTask
          ? nextTask.timeline_start_min - task.timeline_end_min
          : Infinity;
        if (nextTask && !isSmallTask(nextTask) && gapToNext <= timelineMaxAttachGapMin) {
          pendingBefore.set(nextTask.id, [
            ...(pendingBefore.get(nextTask.id) || []),
            task,
          ]);
        } else if (previousLayout?.type === "task") {
          previousLayout.after.push(task);
          const end = Math.max(
            previousLayout.task.timeline_end_min,
            ...previousLayout.before.map(getEnd),
            ...previousLayout.after.map(getEnd)
          );
          const start = Math.min(
            previousLayout.task.timeline_start_min,
            ...previousLayout.before.map(getStart),
            ...previousLayout.after.map(getStart)
          );
          previousLayout.height = Math.max(
            minuteToTimelineY(end) - minuteToTimelineY(start),
            timelineMinTaskHeight +
              (previousLayout.before.length + previousLayout.after.length) * 24
          );
        } else {
          result.push(buildTaskLayout(task));
        }
      } else {
        const group = makeSmallGroup(run);

        if (run.length >= timelineStandaloneSmallGroupSize) {
          result.push({
            type: "group",
            id: group.id,
            tasks: run,
            top: minuteToTimelineY(group.timeline_start_min),
            height: getSmallGroupHeight(run),
            startTime: group.computed_start_time,
            endTime: group.computed_end_time,
          });
        } else if (nextTask && !isSmallTask(nextTask) &&
          nextTask.timeline_start_min - group.timeline_end_min <= timelineMaxAttachGapMin) {
          pendingBefore.set(nextTask.id, [
            ...(pendingBefore.get(nextTask.id) || []),
            group,
          ]);
        } else if (previousLayout?.type === "task") {
          previousLayout.after.push(group);
          const end = Math.max(
            previousLayout.task.timeline_end_min,
            ...previousLayout.before.map(getEnd),
            ...previousLayout.after.map(getEnd)
          );
          const start = Math.min(
            previousLayout.task.timeline_start_min,
            ...previousLayout.before.map(getStart),
            ...previousLayout.after.map(getStart)
          );
          previousLayout.height = Math.max(
            minuteToTimelineY(end) - minuteToTimelineY(start),
            timelineMinTaskHeight +
              (previousLayout.before.length + previousLayout.after.length) * 24
          );
        } else {
          result.push({
            type: "group",
            id: group.id,
            tasks: run,
            top: minuteToTimelineY(group.timeline_start_min),
            height: getSmallGroupHeight(run),
            startTime: group.computed_start_time,
            endTime: group.computed_end_time,
          });
        }
      }

      index = cursor - 1;
    }

    return result;
  }, [tasksWithComputedTime, minuteToTimelineY, getSmallGroupHeight]);

  const buildTemplateFromTasks = () =>
    tasksWithComputedTime.map((t) => ({
      title: t.title,
      start_time: t.start_time ? t.start_time.slice(0, 5) : null,
      start_day_offset: Number(t.start_day_offset) || 0,
      duration_min: t.duration_min,
      priority: t.priority,
      category: t.category,
      subtasks: t.subtasks || [],
    }));

  const reloadCategories = async () => {
    try {
      const items = await fetchCategories();
      setCategories(categoriesArrayToMap(items));
    } catch (e) {
      console.error(e);
    }
  };

  const openImportWeekModal = async () => {
    if (isTemplateMode) return; // импорт из недели недоступен при редактировании шаблона
    const isSameView = watchView();
    setBulkActionError("");
    setImportError("");
    try {
      setImportLoading(true);
      const items = await fetchWeekImportCandidates(dayString, 2, 7);
      if (!isSameView()) return;
      setWeekImportCandidates(items || []);
      setSelectedImportItems([]);
      setIsImportWeekOpen(true);
    } catch (e) {
      console.error(e);
      if (isSameView()) setBulkActionError(errorText(e, "Не удалось загрузить задачи недели."));
    } finally {
      setImportLoading(false);
    }
  };

  const closeImportWeekModal = () => {
    setIsImportWeekOpen(false);
    setWeekImportCandidates([]);
    setSelectedImportItems([]);
  };

  const makeImportKey = (item) => `${item.week_task_id}_${item.import_day}`;

  const toggleImportItem = (item) => {
    const key = makeImportKey(item);

    setSelectedImportItems((prev) =>
      prev.includes(key)
        ? prev.filter((x) => x !== key)
        : [...prev, key]
    );
  };

  const submitImportWeekTasks = async () => {
  const selectedItems = weekImportCandidates.filter((item) =>
    selectedImportItems.includes(makeImportKey(item))
  );

  if (selectedItems.length === 0 || isImporting) return;

  const isSameView = watchView();
  setImportError("");
  setIsImporting(true);
  try {
    await importWeekTasksToDay(
  dayString,
  selectedItems.map((item) => ({
    week_task_id: item.week_task_id,
    import_day: item.import_day,
    is_overdue: !!item.is_overdue,
  }))
);

    if (isSameView()) await loadTasks();
    closeImportWeekModal();
  } catch (e) {
    console.error(e);
    setImportError(errorText(e, "Не удалось импортировать задачи."));
  } finally {
    setIsImporting(false);
  }
};



  useEffect(() => {
    const createHandler = () => openCreateModal(null);
    const importHandler = () => openImportWeekModal();

    window.addEventListener("open-day-create-task", createHandler);
    window.addEventListener("open-day-import-week", importHandler);

    return () => {
      window.removeEventListener("open-day-create-task", createHandler);
      window.removeEventListener("open-day-import-week", importHandler);
    };
  });

  const beginTaskDrag = (taskId) => {
    const currentTasks = dragOrderRef.current || tasks;
    const index = currentTasks.findIndex((task) => task.id === taskId);
    const isSelected = selectedTaskIdSet.has(taskId);
    const taskIds = isSelected
      ? currentTasks.filter((task) => selectedTaskIdSet.has(task.id)).map((task) => task.id)
      : [taskId];

    if (!isSelected) setSelectedTaskIds([]);

    draggedTaskIdRef.current = taskId;
    draggedTaskIdsRef.current = taskIds;
    dragOrderRef.current = currentTasks;
    droppedOnTrashRef.current = false;
    trashActiveRef.current = false;
    dragIndexRef.current = index;
    setDraggedTaskIds(taskIds);
    setDragIndex(index);
    setIsTrashActive(false);
    setBulkActionError("");
    setHoveredTaskId(null);
    setHoverInsertSide(null);
    return { index, taskIds };
  };

  const onDragStart = (e, taskId) => {
    const { index, taskIds } = beginTaskDrag(taskId);
    const card = e.currentTarget.closest(".day-task-item");
    if (card && e.dataTransfer) {
      const dragPreview = document.createElement("div");
      dragPreview.className = "day-task-drag-preview";
      dragPreview.textContent = "Перемещение задач";
      document.body.appendChild(dragPreview);
      e.dataTransfer.setDragImage(dragPreview, 24, 18);
      requestAnimationFrame(() => dragPreview.remove());
      e.dataTransfer.effectAllowed = "move";
      try {
        e.dataTransfer.setData("text/plain", JSON.stringify({ index, taskIds }));
      } catch { /* setData может бросить в некоторых браузерах */ }
    }
  };

  const cancelDragHoverTimer = () => {
    if (dragHoverTimerRef.current !== null) {
      clearTimeout(dragHoverTimerRef.current);
      dragHoverTimerRef.current = null;
    }
    dragHoverTargetRef.current = null;
    setHoveredTaskId(null);
    setHoverInsertSide(null);
  };

  const scheduleSwap = (targetId, position) => {
    const hoverKey = `${targetId}:${position}`;
    dragHoverTargetRef.current = hoverKey;
    const target = (dragOrderRef.current || tasks).find((task) => task.id === targetId);
    if (target) setHoveredTaskId(target.id);
    setHoverInsertSide(null);
    dragHoverTimerRef.current = setTimeout(() => {
      dragHoverTimerRef.current = null;
      dragHoverTargetRef.current = null;
      const movingIds = draggedTaskIdsRef.current;
      const draggedTaskId = draggedTaskIdRef.current;
      if (!draggedTaskId || movingIds.includes(targetId)) return;

      setTasks((prev) => {
        const next = moveTaskGroup(prev, movingIds, targetId, position);
        dragOrderRef.current = next;
        const nextIndex = next.findIndex((task) => task.id === draggedTaskId);
        dragIndexRef.current = nextIndex;
        setDragIndex(nextIndex);
        return next;
      });

      setHoveredTaskId(null);
    }, 80);
  };

  const onDragOver = (e, targetId) => {
    e.preventDefault();
    const currentTasks = dragOrderRef.current || tasks;
    const movingIdSet = new Set(draggedTaskIdsRef.current);
    const targetIndex = currentTasks.findIndex((task) => task.id === targetId);
    const movingIndexes = currentTasks
      .map((task, index) => (movingIdSet.has(task.id) ? index : -1))
      .filter((index) => index !== -1);

    if (targetIndex === -1 || movingIdSet.has(targetId) || movingIndexes.length === 0) {
      cancelDragHoverTimer();
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    const firstMovingIndex = Math.min(...movingIndexes);
    const lastMovingIndex = Math.max(...movingIndexes);
    let position;

    if (targetIndex < firstMovingIndex) {
      if (e.clientY > midY) {
        cancelDragHoverTimer();
        return;
      }
      position = "before";
    } else if (targetIndex > lastMovingIndex) {
      if (e.clientY < midY) {
        cancelDragHoverTimer();
        return;
      }
      position = "after";
    } else {
      position = e.clientY < midY ? "before" : "after";
    }

    const hoverKey = `${targetId}:${position}`;
    if (dragHoverTargetRef.current === hoverKey) return;

    cancelDragHoverTimer();
    scheduleSwap(targetId, position);
  };

  const resetDragState = () => {
    cancelDragHoverTimer();
    dragIndexRef.current = null;
    draggedTaskIdRef.current = null;
    draggedTaskIdsRef.current = [];
    dragOrderRef.current = null;
    trashActiveRef.current = false;
    setDragIndex(null);
    setDraggedTaskIds([]);
    setIsTrashActive(false);
  };

  const onDragEnd = async () => {
    const wasDroppedOnTrash = droppedOnTrashRef.current;
    const finalTasks = dragOrderRef.current || tasks;
    const draggedCount = draggedTaskIdsRef.current.length;
    const isSameView = watchView();
    resetDragState();

    if (wasDroppedOnTrash) {
      droppedOnTrashRef.current = false;
      return;
    }

    try {
      // Одиночный drag сохраняет прежнее поведение с временными якорями.
      // Группа остаётся цельным блоком: это важнее автоматической пересортировки.
      const hasFixed = draggedCount === 1 && finalTasks.some((task) => task.start_time);
      if (hasFixed) {
        const sorted = sortTasksByTime(finalTasks);
        const changed = sorted.some((task, index) => task.id !== finalTasks[index].id);
        if (changed) {
          await persistReorder(sorted.map((task) => task.id));
          if (isSameView()) {
            setTasks(sorted.map((task, index) => ({ ...task, order_index: index })));
          }
          return;
        }
      }
      await persistReorder(finalTasks.map((task) => task.id));
    } catch (err) {
      console.error(err);
      if (!isSameView()) return;
      setBulkActionError("Не удалось сохранить новый порядок задач.");
      loadTasks();
    }
  };

  const deleteDraggedTasks = async (requestedIds) => {
    if (bulkDeleteViewRef.current) return;
    const taskIds = Array.isArray(requestedIds) ? requestedIds : draggedTaskIdsRef.current;
    if (taskIds.length === 0) return;

    const previousTasks = Array.isArray(requestedIds) ? tasks : dragOrderRef.current || tasks;
    const deletedIdSet = new Set(taskIds);
    const isSameView = watchView();
    droppedOnTrashRef.current = true;
    resetDragState();
    setTasks(previousTasks.filter((task) => !deletedIdSet.has(task.id)));
    setSelectedTaskIds((prev) => prev.filter((id) => !deletedIdSet.has(id)));
    bulkDeleteViewRef.current = viewRef.current;

    try {
      const results = await Promise.allSettled(taskIds.map((id) => persistDelete(id)));
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
    } catch (err) {
      console.error(err);
      if (!isSameView()) return;
      setBulkActionError("Не удалось удалить все выбранные задачи. План обновлён с сервера.");
      if (isTemplateMode) {
        setTasks(previousTasks);
        setSelectedTaskIds(taskIds);
      } else {
        loadTasks();
      }
    } finally {
      bulkDeleteViewRef.current = null;
      if (missedRefreshRef.current && isSameView()) loadTasks();
    }
  };

  const onTrashDragOver = (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    trashActiveRef.current = true;
    setIsTrashActive(true);
  };

  const onTrashDragLeave = (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    trashActiveRef.current = false;
    setIsTrashActive(false);
  };

  const onTrashDrop = (e) => {
    e.preventDefault();
    deleteDraggedTasks();
  };

  const touchStartPosRef = useRef(null);
  const touchPendingTaskIdRef = useRef(null);

  const onTouchStart = (e, taskId) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
    touchPendingTaskIdRef.current = taskId;
  };

  const onTouchMove = (e) => {
    const startPos = touchStartPosRef.current;
    const pendingTaskId = touchPendingTaskIdRef.current;
    if (startPos === null || pendingTaskId === null) return;

    const touch = e.touches[0];
    if (!touch) return;

    if (dragIndexRef.current === null) {
      const dx = touch.clientX - startPos.x;
      const dy = touch.clientY - startPos.y;
      if (Math.hypot(dx, dy) < 8) return;
      beginTaskDrag(pendingTaskId);
    }

    const target = document.elementFromPoint(touch.clientX, touch.clientY);
    if (!target) {
      cancelDragHoverTimer();
      return;
    }

    if (target.closest(".day-task-trash")) {
      cancelDragHoverTimer();
      trashActiveRef.current = true;
      setIsTrashActive(true);
      return;
    }

    if (trashActiveRef.current) {
      trashActiveRef.current = false;
      setIsTrashActive(false);
    }

    const taskEl = target.closest("[data-task-id]");
    if (!taskEl) {
      cancelDragHoverTimer();
      return;
    }

    const targetId = Number(taskEl.dataset.taskId);
    const currentTasks = dragOrderRef.current || tasks;
    const targetIndex = currentTasks.findIndex((task) => task.id === targetId);
    const movingIdSet = new Set(draggedTaskIdsRef.current);
    const movingIndexes = currentTasks
      .map((task, index) => (movingIdSet.has(task.id) ? index : -1))
      .filter((index) => index !== -1);
    if (Number.isNaN(targetId) || targetIndex === -1 || movingIdSet.has(targetId)) {
      cancelDragHoverTimer();
      return;
    }

    const rect = taskEl.getBoundingClientRect();
    const midY = rect.top + rect.height / 2;
    const firstMovingIndex = Math.min(...movingIndexes);
    const lastMovingIndex = Math.max(...movingIndexes);
    let position;

    if (targetIndex < firstMovingIndex) {
      if (touch.clientY > midY) return;
      position = "before";
    } else if (targetIndex > lastMovingIndex) {
      if (touch.clientY < midY) return;
      position = "after";
    } else {
      position = touch.clientY < midY ? "before" : "after";
    }

    const hoverKey = `${targetId}:${position}`;
    if (dragHoverTargetRef.current === hoverKey) return;

    cancelDragHoverTimer();
    scheduleSwap(targetId, position);
  };

  const onTouchEnd = () => {
    const wasDragging = dragIndexRef.current !== null;
    const shouldDelete = trashActiveRef.current;
    touchStartPosRef.current = null;
    touchPendingTaskIdRef.current = null;
    if (shouldDelete) deleteDraggedTasks();
    else if (wasDragging) onDragEnd();
  };

  const onTouchCancel = () => {
    const wasDragging = dragIndexRef.current !== null;
    touchStartPosRef.current = null;
    touchPendingTaskIdRef.current = null;
    trashActiveRef.current = false;
    setIsTrashActive(false);
    if (wasDragging) onDragEnd();
  };

  const openCreateModal = (beforeTaskId = null) => {
    setHoveredTaskId(null);
    setHoverInsertSide(null);

    setForm({
      title: "",
      duration: "",
      priority: "medium",
      category: categories.home ? "home" : Object.keys(categories)[0] || "",
      subtasks: [],
      start_time: "",
      start_day_offset: 0,
      end_time: "",
      remind: false,
      remind_lead: defaultRemindLead,
    });
    setTimeMode("duration");

    setNewSubtaskTitle("");
    setEditingTaskId(null);
    setUnsavedShift(null);
    setInsertBeforeId(beforeTaskId);
    setIsModalOpen(true);
  };

  const openEditModal = (task) => {
    setHoveredTaskId(null);
    setHoverInsertSide(null);

    const hasRange = !!task.start_time;
    const startSliced = hasRange ? task.start_time.slice(0, 5) : "";
    const endTime = hasRange && task.duration_min
      ? splitExtendedTime(addMinutesToTime(startSliced, task.duration_min)).clock
      : "";

    setForm({
      title: task.title || "",
      duration: hasRange ? "" : minutesToDurationString(task.duration_min),
      priority: task.priority || "medium",
      category:
        task.category ||
        (categories.home ? "home" : Object.keys(categories)[0] || ""),
      subtasks: task.subtasks || [],
      start_time: startSliced,
      start_day_offset: Number(task.start_day_offset) || 0,
      end_time: endTime,
      remind: task.remind_lead_min != null,
      remind_lead:
        task.remind_lead_min != null ? task.remind_lead_min : defaultRemindLead,
    });
    setTimeMode(hasRange ? "range" : "duration");

    setNewSubtaskTitle("");
    setEditingTaskId(task.id);
    setInsertBeforeId(null);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setHoveredTaskId(null);
    setHoverInsertSide(null);
    setIsModalOpen(false);
    setEditingTaskId(null);
    setInsertBeforeId(null);
    setUnsavedShift(null);
    setFormError(null);
    setTimeMode("duration");
  };

  const handleTaskMouseMove = (e, taskId) => {
    if (dragIndexRef.current !== null) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const height = rect.height;

    const topZone = height * 0.2;
    const bottomZone = height * 0.8;

    setHoveredTaskId(taskId);

    if (y <= topZone) {
      setHoverInsertSide("top");
    } else if (y >= bottomZone) {
      setHoverInsertSide("bottom");
    } else {
      setHoverInsertSide(null);
    }
  };

  const handleTaskMouseLeave = (e) => {
    const next = e.relatedTarget;

    if (
      next &&
      next instanceof HTMLElement &&
      next.closest(".day-hover-insert")
    ) {
      return;
    }

    setHoveredTaskId(null);
    setHoverInsertSide(null);
  };

  const hideInsertHover = () => {
    setHoveredTaskId(null);
    setHoverInsertSide(null);
  };

  const handleFormChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    if (name === "start_time" || name === "end_time") setFormError(null);
  };

  const sortTasksByTime = (taskList) => {
    let offset = 0;
    const dayStartMinutes = timeStringToMinutes(dayStartTime);

    const withMin = taskList.map((t, i) => {
      if (t.start_time) {
        offset =
          clockAndDayOffsetToMinutes(
            t.start_time.slice(0, 5),
            t.start_day_offset
          ) - dayStartMinutes;
      }
      const startMin = dayStartMinutes + offset;
      offset += t.duration_min || 0;
      return { task: t, startMin, idx: i };
    });

    return [...withMin]
      .sort((a, b) => {
        if (a.startMin !== b.startMin) return a.startMin - b.startMin;
        const aFixed = a.task.start_time ? 0 : 1;
        const bFixed = b.task.start_time ? 0 : 1;
        if (aFixed !== bFixed) return aFixed - bFixed;
        return a.idx - b.idx;
      })
      .map(({ task }) => task);
  };

  const doCreateOrUpdate = async (body, shift) => {
    if (isSaving) return;
    setIsSaving(true);
    const isSameView = watchView();
    let newTasks = taskRows;
    let created = null;
    let pendingShift = shift;
    try {
      if (editingTaskId === null) {
        created = await persistCreate(body);

        if (insertBeforeId == null) {
          newTasks = [...taskRows, created];
        } else {
          const index = taskRows.findIndex((t) => t.id === insertBeforeId);
          const copy = [...taskRows];
          copy.splice(index === -1 ? copy.length : index, 0, created);
          newTasks = copy;
        }
      } else {
        const updated = await enqueue(editingTaskId, () => persistUpdate(editingTaskId, body));
        newTasks = taskRows.map((t) => (t.id === editingTaskId ? updated : t));
      }

      if (pendingShift) {
        const { task, start, dayOffset } = pendingShift;
        const shifted = await enqueue(task.id, (row) =>
          persistUpdate(task.id, {
            ...(row || task),
            start_time: start,
            start_day_offset: dayOffset,
          })
        );
        newTasks = newTasks.map((t) => (t.id === shifted.id ? shifted : t));
        pendingShift = null;
      }

      if (body.start_time) {
        const sorted = sortTasksByTime(newTasks);
        const changed = sorted.some((t, i) => t.id !== newTasks[i].id);
        if (changed) {
          await persistReorder(sorted.map((t) => t.id));
          newTasks = sorted;
        }
      }

      if (isSameView()) setTasks(newTasks);
      closeModal();
    } catch (err) {
      console.error(err);
      const message = created
        ? "Задача создана, но порядок или сдвиг задач не сохранился. Сохраните ещё раз."
        : errorText(err, "Не удалось сохранить задачу.");
      if (created && !isSameView()) {
        closeModal();
        setBulkActionError(message);
        return;
      }
      if (created) {
        // Повтор должен доделать оставшиеся шаги, а не создать вторую задачу.
        setTasks(newTasks);
        setEditingTaskId(created.id);
        setInsertBeforeId(null);
      }
      setUnsavedShift(pendingShift);
      setFormError(message);
      setIsModalOpen(true);
    } finally {
      setIsSaving(false);
    }
  };

  const handleForceSubmit = () => {
    if (!conflictState) return;
    const { body, conflictTask, newFixedStart, newFixedStartDayOffset } = conflictState;
    setConflictState(null);
    doCreateOrUpdate(body, {
      task: conflictTask,
      start: newFixedStart,
      dayOffset: newFixedStartDayOffset,
    });
  };

  // Применение шаблона. Если расписание (с учётом начала дня и уже
  // существующих задач) выходит за полночь — сначала предупреждаем и спрашиваем.
  const applyTemplateWithCheck = async (tpl, force = false) => {
    if (isSaving) return;
    const dayStartMin = timeStringToMinutes(dayStartTime);
    const tplDuration = (tpl.tasks || []).reduce(
      (sum, t) => sum + (t.duration_min || 0),
      0
    );
    const existingDuration = tasks.reduce(
      (sum, t) => sum + (t.duration_min || 0),
      0
    );

    // Бэк жёстко запрещает, когда суммарная длительность задач > 24ч —
    // такое в сутки не влезает в принципе. Показываем запрет сразу, без
    // бессмысленного «Применить».
    if (existingDuration + tplDuration > 48 * 60) {
      setApplyTemplateError(
        "Суммарная длительность задач превышает 48 часов — шаблон не помещается в план."
      );
      setTemplateOverflowConfirm(null);
      return;
    }

    // По длительности влезает, но из-за позднего начала дня расписание
    // заходит за полночь — это бэк разрешает, поэтому спрашиваем подтверждение.
    const currentEndMin = tasksWithComputedTime.reduce(
      (max, t) => Math.max(max, t.timeline_end_min || dayStartMin),
      dayStartMin
    );
    const projectedEndMin = currentEndMin + tplDuration;

    if (projectedEndMin > dayStartMin + 48 * 60) {
      setApplyTemplateError("План не может продолжаться более 48 часов от начала дня.");
      setTemplateOverflowConfirm(null);
      return;
    }

    if (!force && projectedEndMin > 1440) {
      setTemplateOverflowConfirm({
        tpl,
        endTime: formatPlanTime(projectedEndMin),
      });
      return;
    }

    const isSameView = watchView();
    try {
      setIsSaving(true);
      setApplyTemplateError("");
      await applyDayTemplate(tpl.id, dayString);
      if (isSameView()) {
        // Шаблон мог задать начало дня — подтянем актуальные настройки.
        if (tpl.day_start) loadDayStart().catch(console.error);
        await loadTasks();
      }
      setIsApplyTemplateOpen(false);
      setEditingTemplateId(null);
      setTemplateOverflowConfirm(null);
    } catch (e) {
      const msg = e?.message || "";
      setApplyTemplateError(
        msg.includes("48")
          ? "План не может продолжаться более 48 часов от начала дня."
          : "Не удалось применить шаблон."
      );
      setTemplateOverflowConfirm(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    if (!form.title.trim()) return;

    let durationMin;
    let startTime;
    let startDayOffset = 0;

    if (timeMode === "duration") {
      durationMin = durationStringToMinutes(form.duration);
      if (form.duration && durationMin === null) {
        setFormError("Введите длительность в формате ЧЧ:ММ, например 01:30");
        return;
      }
      startTime = "";
    } else {
      if (!form.start_time || !form.end_time) {
        setFormError("Укажите время начала и конца");
        return;
      }
      const startMin = clockAndDayOffsetToMinutes(
        form.start_time,
        form.start_day_offset
      );
      let endMin =
        (Number(form.start_day_offset) || 0) * 1440 +
        timeStringToMinutes(form.end_time);
      if (endMin <= startMin) endMin += 1440;
      durationMin = endMin - startMin;
      startTime = form.start_time;
      startDayOffset = Number(form.start_day_offset) || 0;
    }

    if (durationMin) {
      const currentTotal = tasks.reduce(
        (sum, t) => sum + (editingTaskId !== null && t.id === editingTaskId ? 0 : t.duration_min || 0),
        0
      );
      if (currentTotal + durationMin > 48 * 60) {
        setFormError("План не может продолжаться более 48 часов.");
        return;
      }
    }

    if (formTimePreview?.exceedsLimit) {
      setFormError("План не может продолжаться более 48 часов от начала дня.");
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
      let anchorTime;
      if (editingTaskId !== null) {
        const current = tasksWithComputedTime.find((t) => t.id === editingTaskId);
        anchorTime = current ? current.computed_start_time : dayStartTime;
      } else if (insertBeforeId != null) {
        const insertIdx = tasksWithComputedTime.findIndex((t) => t.id === insertBeforeId);
        anchorTime =
          insertIdx <= 0
            ? dayStartTime
            : tasksWithComputedTime[insertIdx - 1].computed_end_time;
      } else {
        const last = tasksWithComputedTime[tasksWithComputedTime.length - 1];
        anchorTime = last ? last.computed_end_time : dayStartTime;
      }
      const normalizedAnchor = splitExtendedTime(anchorTime);
      body.remind_anchor_time = normalizedAnchor.clock;
      body.remind_anchor_day_offset = normalizedAnchor.dayOffset;
    }

    if (startTime) {
      const newStart = clockAndDayOffsetToMinutes(startTime, startDayOffset);
      const newEnd = newStart + (durationMin || 0);

      for (const t of tasksWithComputedTime) {
        if (!t.start_time) continue;
        if (editingTaskId !== null && t.id === editingTaskId) continue;

        const existStart = clockAndDayOffsetToMinutes(
          t.start_time,
          t.start_day_offset
        );
        const existEnd = existStart + (t.duration_min || 0);
        const overlaps = newStart === existStart || (newStart < existEnd && existStart < newEnd);


        if (overlaps) {
          setFormError(
            `Нельзя создать задачу с временем начала ${formatPlanTime(newStart)} — в это время уже есть задача «${t.title}»`
          );
          return;
        }
      }
    }

    if (editingTaskId === null && durationMin && insertBeforeId !== null) {
      const insertIdx = tasksWithComputedTime.findIndex((t) => t.id === insertBeforeId);
      if (insertIdx !== -1) {
        const taskBStartStr =
          insertIdx === 0
            ? dayStartTime
            : tasksWithComputedTime[insertIdx - 1].computed_end_time;
        const taskBEndMin = timeStringToMinutes(taskBStartStr) + durationMin;

        for (let j = insertIdx; j < tasksWithComputedTime.length; j++) {
          const ct = tasksWithComputedTime[j];
          if (ct.start_time) {
            const fixedMin = clockAndDayOffsetToMinutes(
              ct.start_time,
              ct.start_day_offset
            );
            if (taskBEndMin > fixedMin) {
              const shiftedStart = splitExtendedMinutes(taskBEndMin);
              if (shiftedStart.dayOffset > 1) {
                setFormError(
                  "Зафиксированную задачу нельзя автоматически сдвинуть дальше следующего дня."
                );
                return;
              }
              setIsModalOpen(false);
              setConflictState({
                body,
                conflictTask: ct,
                newFixedStart: shiftedStart.clock,
                newFixedStartDayOffset: shiftedStart.dayOffset,
              });
              return;
            }
            break;
          }
        }
      }
    }

    await doCreateOrUpdate(body, editingTaskId === null ? null : unsavedShift);
  };

  // Возвращает, удалось ли сохранить. extra — поля только для запроса.
  const saveTaskChange = async (taskId, apply, extra = {}) => {
    setBulkActionError("");
    try {
      await changeTask(taskId, apply, (row) => persistUpdate(taskId, { ...row, ...extra }));
      return true;
    } catch (err) {
      console.error(err);
      setBulkActionError(errorText(err, "Не удалось сохранить изменения задачи."));
      return false;
    }
  };

  // Ошибку показывает сам VolumeLogControl.
  const saveVolume = (taskId, done) =>
    enqueue(taskId, () => logDayTaskVolume(dayString, taskId, done));

  const toggleTaskReminder = async (task) => {
    if (task.status === 1) return;
    // Вкл — с дефолтным N из настроек, выкл — «-1» снимает напоминание.
    const nextLead = task.remind_lead_min != null ? null : defaultRemindLead;
    const extra = { remind_lead_min: nextLead ?? -1 };
    // Без фиксированного времени (режим «Длительность») серверу нужен
    // якорь — снимок текущего вычисленного времени начала задачи.
    if (!task.start_time) {
      const normalizedAnchor = splitExtendedTime(task.computed_start_time);
      extra.remind_anchor_time = normalizedAnchor.clock;
      extra.remind_anchor_day_offset = normalizedAnchor.dayOffset;
    }
    await saveTaskChange(task.id, (t) => ({ ...t, remind_lead_min: nextLead }), extra);
  };

  const cycleStatus = async (task) => {
    const nextStatus = task.status === 1 ? 0 : 1;
    await saveTaskChange(task.id, (t) => ({ ...t, status: nextStatus }));
  };

  const removeTask = async (task) => {
    setBulkActionError("");
    try {
      await persistDelete(task.id);
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
      setSelectedTaskIds((prev) => prev.filter((id) => id !== task.id));
    } catch (err) {
      console.error(err);
      setBulkActionError(errorText(err, "Не удалось удалить задачу."));
    }
  };

  const addSubtaskToForm = () => {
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
  };

  const removeSubtaskFromForm = (id) => {
    setForm((prev) => ({
      ...prev,
      subtasks: prev.subtasks.filter((s) => s.id !== id),
    }));
  };

  const setInlineTitle = (taskId, value) => {
    setInlineSubtaskTitles((prev) => ({ ...prev, [taskId]: value }));
  };

  const addSubtaskInline = async (task, title) => {
    const trimmed = title.trim();
    if (!trimmed) return;

    const newSub = {
      id: Date.now(),
      title: trimmed,
      done: false,
    };

    setInlineTitle(task.id, "");
    const saved = await saveTaskChange(task.id, (t) => {
      const subtasks = t.subtasks || [];
      return subtasks.some((s) => s.id === newSub.id) ? t : { ...t, subtasks: [...subtasks, newSub] };
    });
    if (!saved) {
      // Вернуть текст, если за это время не начали вводить новый.
      setInlineSubtaskTitles((prev) => (prev[task.id] ? prev : { ...prev, [task.id]: title }));
    }
  };

  const removeSubtaskInline = async (task, subtaskId) => {
    await saveTaskChange(task.id, (t) => ({
      ...t,
      subtasks: (t.subtasks || []).filter((s) => s.id !== subtaskId),
    }));
  };

  const toggleSubtask = async (task, subtask) => {
    await saveTaskChange(task.id, (t) => withSubtaskDone(t, subtask.id, !subtask.done));
  };

  const toggleExpandedTask = (taskId) => {
    setExpandedTaskId((prev) => (prev === taskId ? null : taskId));
  };

  const renderSmallTaskRow = (task) => {
    const isDone = task.status === 1;

    return (
      <div
        key={task.id}
        className={
          "day-timeline-attached-task day-timeline-attached-task--checkable" +
          (isDone ? " is-done" : "") +
          (remindMode && !isDone ? " remind-pickable" : "") +
          (remindMode && !isDone && task.remind_lead_min != null
            ? " remind-picked"
            : "")
        }
        onClick={(e) => {
          if (remindMode && !isDone) {
            e.stopPropagation();
            toggleTaskReminder(task);
          }
        }}
      >
        <label
          className="day-timeline-small-check"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="checkbox"
            checked={isDone}
            aria-label={`Выполнить задачу: ${task.title}`}
            onChange={() => cycleStatus(task)}
          />
          <span />
        </label>
        <span className="day-timeline-small-title">
          {task.title}
          {task.remind_lead_min != null && !isDone && (
            <span
              className="day-task-remind-ind"
              title={`Напоминание за ${task.remind_lead_min} мин до начала`}
            >
              <BellIcon size={11} strokeWidth={2.2} />
            </span>
          )}
        </span>
        {!isTemplateMode && task.volume && (
          <VolumeLogControl
            volume={task.volume}
            onSave={(done) => saveVolume(task.id, done)}
          />
        )}
        <em>
          {formatPlanTime(task.computed_start_time)}
          {task.duration_min ? ` – ${formatPlanTime(task.computed_end_time)}` : ""}
        </em>
      </div>
    );
  };

  const renderTimelineAttachedItem = (item) => {
    if (item.type === "attached-group") {
      const isExpanded = expandedTimelineGroupId === item.id;

      return (
        <div key={item.id} className="day-timeline-attached-wrap">
          <button
            type="button"
            className="day-timeline-attached-task day-timeline-attached-task--button"
            aria-expanded={isExpanded}
            onClick={(e) => {
              e.stopPropagation();
              setExpandedTimelineGroupId((prev) =>
                prev === item.id ? null : item.id
              );
            }}
          >
            <span>{item.title}</span>
            <em>
              {formatPlanTime(item.computed_start_time)} – {formatPlanTime(item.computed_end_time)}
            </em>
            <strong><DisclosureIcon open={isExpanded} /></strong>
          </button>

          {isExpanded && (
            <div className="day-timeline-attached-list">
              {item.tasks.map(renderSmallTaskRow)}
            </div>
          )}
        </div>
      );
    }

    return renderSmallTaskRow(item);
  };

  const subtaskModalTask = tasksWithComputedTime.find((t) => t.id === timelineSubtaskTaskId);
  const actionNotice = (
    <ErrorNotice message={bulkActionError} onClose={() => setBulkActionError("")} />
  );
  const showActionNotice = Boolean(bulkActionError) && !subtaskModalTask;
  const dayNotices = (showActionNotice || tasksLoadFailed) && (
    <>
      {showActionNotice && actionNotice}
      {tasksLoadFailed && (
        <ErrorNotice message="Не удалось загрузить задачи этого дня." onRetry={loadTasks} />
      )}
    </>
  );

  const sidePanel = (
    <aside
      className={
        "day-side-panel" + (isTemplateMode ? " is-template-disabled" : "")
      }
    >
      <DayNotes key={dayString} day={dayString} disabled={isTemplateMode} />

      <DayGoalsPanel selectedDay={dayString} />
    </aside>
  );

  return (
    <div className="day-tasks-page">
      <div className="day-tasks-wrapper">
        {isTemplateMode && (
          <div className="template-edit-banner">
            <div className="template-edit-banner-main">
              <span className="template-edit-banner-label">✎ Шаблон:</span>
              <input
                className="template-edit-banner-name"
                aria-label="Название шаблона"
                type="text"
                value={editingTemplateName}
                onChange={(e) => setEditingTemplateName(e.target.value)}
                placeholder="Название шаблона"
              />
              <TemplateColorPicker colors={TEMPLATE_COLORS} value={editingTemplateColor} onChange={setEditingTemplateColor} />
            </div>
            <div className="template-edit-banner-actions">
              <button
                type="button"
                className="primary-btn"
                disabled={!editingTemplateName.trim() || isTemplateSaving}
                onClick={saveTemplateEdit}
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

        <div className="day-plan-toolbar">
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
              onClick={() => { setSaveTemplateError(""); setIsSaveTemplateOpen(true); }}
            >
              Сохранить как шаблон
            </button>

            <button
              type="button"
              className="secondary-btn"
              disabled={isTemplateMode}
              onClick={async () => {
                setBulkActionError("");
                try {
                  const list = await fetchDayTemplates();
                  setTemplates(list);
                  setIsApplyTemplateOpen(true);
                } catch (e) {
                  console.error(e);
                  setBulkActionError(errorText(e, "Не удалось загрузить шаблоны."));
                }
              }}
            >
              Применить шаблон
            </button>

            {!isTemplateMode &&
              dayString === formatLocalDate(currentTime) &&
              unfinishedCount > 0 && (
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent("open-overdue-modal"))
                  }
                  title="Разобрать незакрытые задачи: перенести или отметить"
                >
                  Незакрытые ({unfinishedCount})
                </button>
              )}
          </div>

          <div className="day-toolbar-right">
            {!isTemplateMode && user?.daily_successes_enabled && (
              <DailySuccessesButton key={dayString} day={dayString} categories={categories} onCategoriesChanged={reloadCategories} />
            )}
            {!isTemplateMode && (
              <button
                type="button"
                className={
                  "day-remind-mode-btn" +
                  (remindMode ? " day-remind-mode-btn--active" : "")
                }
                title="Режим напоминаний: отметь задачи, о которых напомнить"
                aria-pressed={remindMode}
                onClick={() => { setRemindMode((prev) => !prev); setSelectedTaskIds([]); }}
              >
                <BellIcon />
              </button>
            )}

            <div className="day-view-toggle" aria-label="Режим отображения">
              <button
                type="button"
                className={viewMode === "timeline" ? "active" : ""}
                onClick={() => { setViewMode("timeline"); setSelectedTaskIds([]); }}
              >
                Таймлайн
              </button>

              <button
                type="button"
                className={viewMode === "list" ? "active" : ""}
                onClick={() => setViewMode("list")}
              >
                Список
              </button>
            </div>
          </div>
        </div>

        {remindMode && !isTemplateMode && (
          <div className="day-remind-mode-hint">
            <BellIcon size={14} /> Нажимай на задачи, чтобы выделить их — бот и
            колокольчик напомнят за {defaultRemindLead} мин до начала. Своё
            время — в редактировании задачи.
          </div>
        )}

        <div className="day-start-bar">
          <span>Начало дня:</span>
          {/* В режиме шаблона начало дня сохраняется вместе с шаблоном
              (кнопка «Сохранить шаблон»), а не в настройки реального дня. */}
          <DayStartInput
            key={isTemplateMode ? "template" : dayString}
            value={dayStartTime}
            disabled={isTemplateMode && !templateSaveDayStart}
            onChange={setDayStartEdit}
            onSave={isTemplateMode ? undefined : saveDayStart}
          />
          {isTemplateMode && (
            <label className="day-start-tpl-check" title="При импорте шаблон установит это время начала дня">
              <input
                type="checkbox"
                checked={templateSaveDayStart}
                onChange={(e) => setTemplateSaveDayStart(e.target.checked)}
              />
              фиксировать в шаблоне
            </label>
          )}
        </div>

        {viewMode !== "list" && dayNotices}

        {viewMode === "list" ? (
          <div className="day-timeline-layout">
          <div className="day-list-pane">
            {selectionMode && (
              <div className="day-list-selection-actions">
                <span>Выбрано: {selectedTaskIds.length}</span>
                <button type="button" className="secondary-btn" onClick={() => setSelectedTaskIds(tasks.map(t => t.id))}>Выбрать всё</button>
                <button
                  type="button"
                  className="day-selection-clear"
                  onClick={() => setSelectedTaskIds([])}
                >
                  Снять выделение
                </button>
              </div>
            )}
            <ul className={"day-tasks-list" + (dragIndex !== null ? " day-tasks-list--dragging" : "")}>
            {/* Здесь, а не над списком: там уведомление закрыла бы панель выделения. */}
            {dayNotices && <li>{dayNotices}</li>}
            {tasksWithComputedTime.map((t, index) => {
            const nextTask = tasksWithComputedTime[index + 1];
            const isHovered = hoveredTaskId === t.id;
            const isSelected = selectedTaskIdSet.has(t.id);
            const isInDraggedGroup = draggedTaskIds.includes(t.id);

            return (
              <li key={t.id} className="day-task-hover-wrap">
                {!isModalOpen && isHovered && hoverInsertSide === "top" && (
                  <button
                    type="button"
                    className="day-hover-insert day-hover-insert--top"
                    onMouseEnter={() => {
                      setHoveredTaskId(t.id);
                      setHoverInsertSide("top");
                    }}
                    onClick={() => openCreateModal(t.id)}
                    aria-label="Добавить задачу перед этой"
                  >
                    <PlusIcon width={16} height={16} />
                  </button>
                )}

                <div
                  ref={setTaskItemRef(t.id)}
                  className={
                    "day-task-item" +
                    (t.status === 1 ? " done" : "") +
                    (t.has_time_conflict ? " day-task-item--conflict" : "") +
                    (isHovered ? " day-task-item--hovered" : "") +
                    (isSelected ? " day-task-item--selected" : "") +
                    (isInDraggedGroup ? " day-task-item--group-dragging" : "") +
                    (index === dragIndex ? " day-task-item--dragging" : "") +
                    (remindMode && t.status !== 1 ? " remind-pickable" : "") +
                    (remindMode && t.status !== 1 && t.remind_lead_min != null
                      ? " remind-picked"
                      : "")
                  }
                  onClick={() => {
                    if (remindMode && t.status !== 1) toggleTaskReminder(t);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setBulkActionError("");
                    setRemindMode(false);
                    setSelectedTaskIds((prev) =>
                      prev.includes(t.id)
                        ? prev.filter((id) => id !== t.id)
                        : [...prev, t.id]
                    );
                  }}
                  aria-selected={isSelected}
                  title={isSelected ? "Выбрано для групповой операции" : "Правый клик — выбрать задачу"}
                  style={{
                    "--task-list-tint": hexToRgba(
                      categories[t.category]?.color,
                      t.status === 1 ? 0.08 : 0.15
                    ),
                  }}
                  data-task-index={index}
                  data-task-id={t.id}
                  onDragOver={(e) => onDragOver(e, t.id)}
                  onDragEnd={onDragEnd}
                  onMouseMove={(e) => handleTaskMouseMove(e, t.id)}
                  onMouseLeave={handleTaskMouseLeave}
                >
                  <div
                    className="day-task-drag-handle"
                    draggable
                    onDragStart={(e) => onDragStart(e, t.id)}
                    onMouseEnter={hideInsertHover}
                    onTouchStart={(e) => onTouchStart(e, t.id)}
                    onTouchMove={onTouchMove}
                    onTouchEnd={onTouchEnd}
                    onTouchCancel={onTouchCancel}
                  >
                    ⋮⋮
                  </div>

                  <label className="day-task-checkbox">
                    <input
                      type="checkbox"
                      checked={selectionMode ? isSelected : t.status === 1}
                      aria-label={`${selectionMode ? "Выбрать" : "Выполнить"} задачу: ${t.title}`}
                      onChange={() => selectionMode
                        ? setSelectedTaskIds(prev => prev.includes(t.id) ? prev.filter(id => id !== t.id) : [...prev, t.id])
                        : cycleStatus(t)}
                    />
                    <span />
                  </label>

                  <div className="day-task-content">
                    <div className="day-task-title">
                      {t.title}
                      <LessonTypeBadge type={t.schedule_lesson_type} />
                    </div>

                    <div className="day-task-meta">
                      {t.has_time_conflict && (
                        <span
                          className="day-task-conflict-tag"
                          title="Время задачи пересекается с предыдущей. Сдвиньте начало или измените время вручную."
                        >
                          ⚠ наложение
                        </span>
                      )}

                      {t.duration_min != null && (
                        <span>{minutesToDurationString(t.duration_min)}</span>
                      )}

                      {t.priority && <span>{t.priority === "high" ? "Важная" : "Обычная"}</span>}

                      {t.category && (
                        <span className="day-task-category" title={categories[t.category]?.title || t.category}>
                          #{categories[t.category]?.title || t.category}
                        </span>
                      )}

                      {!isTemplateMode && t.volume && (
                        <VolumeLogControl
                          volume={t.volume}
                          onSave={(done) => saveVolume(t.id, done)}
                        />
                      )}

                      {t.subtasks && t.subtasks.length > 0 && (
                        <button
                          type="button"
                          className="subtasks-count-btn"
                          aria-expanded={expandedTaskId === t.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpandedTask(t.id);
                          }}
                        >
                          {t.subtasks.length} подзадач
                          <DisclosureIcon open={expandedTaskId === t.id} size={11} />
                        </button>
                      )}
                    </div>

                    {expandedTaskId === t.id && (
                      <div
                        className="subtasks-inline-block"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {t.subtasks && t.subtasks.length > 0 && (
                          <ul className="subtasks-list">
                            {t.subtasks.map((s) => (
                              <li key={s.id} className="subtask-item">
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={!!s.done}
                                    onChange={(e) => {
                                      e.stopPropagation();
                                      toggleSubtask(t, s);
                                    }}
                                  />
                                  <span>{s.title}</span>
                                </label>

                                <button
                                  type="button"
                                  className="subtask-remove-btn"
                                  aria-label={`Удалить подзадачу ${s.title}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeSubtaskInline(t, s.id);
                                  }}
                                >
                                  ×
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}

                        <div className="subtask-inline-add-row">
                          <input
                            type="text"
                            placeholder="Новая подзадача"
                            value={inlineSubtaskTitles[t.id] || ""}
                            onChange={(e) =>
                              setInlineTitle(t.id, e.target.value)
                            }
                            onKeyDown={async (e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                await addSubtaskInline(
                                  t,
                                  inlineSubtaskTitles[t.id] || ""
                                );
                              }
                            }}
                          />

                          <button
                            type="button"
                            aria-label="Добавить подзадачу"
                            onClick={async (e) => {
                              e.stopPropagation();
                              await addSubtaskInline(
                                t,
                                inlineSubtaskTitles[t.id] || ""
                              );
                            }}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {t.remind_lead_min != null && t.status !== 1 && (
                    <span
                      className="day-task-remind-ind"
                      title={`Напоминание за ${t.remind_lead_min} мин до начала`}
                    >
                      <BellIcon size={11} strokeWidth={2.2} />
                    </span>
                  )}

                  <div className={`day-task-time${t.start_time ? " day-task-time--fixed" : ""}`}>
                    {formatPlanTime(t.computed_start_time)}
                    {t.duration_min ? `–${formatPlanTime(t.computed_end_time)}` : null}
                  </div>

                  <div
                    className="day-task-color"
                    style={{
                      backgroundColor:
                        categories[t.category]?.color || "#BBBBBB",
                    }}
                  />

                  <div className="day-task-actions">
                    <button
                      type="button"
                      className="day-task-delete"
                      aria-label={`Удалить задачу ${t.title}`}
                      onClick={() => removeTask(t)}
                    >
                      ×
                    </button>

                    <button
                      type="button"
                      className="day-task-edit"
                      aria-label={`Редактировать задачу ${t.title}`}
                      onClick={() => openEditModal(t)}
                    >
                      ✎
                    </button>
                  </div>
                </div>

                {!isModalOpen && isHovered && hoverInsertSide === "bottom" && (
                  <button
                    type="button"
                    className="day-hover-insert day-hover-insert--bottom"
                    onMouseEnter={() => {
                      setHoveredTaskId(t.id);
                      setHoverInsertSide("bottom");
                    }}
                    onClick={() =>
                      openCreateModal(nextTask ? nextTask.id : null)
                    }
                    aria-label="Добавить задачу после этой"
                  >
                    <PlusIcon width={16} height={16} />
                  </button>
                )}
              </li>
            );
            })}

            {tasksLoaded && tasksWithComputedTime.length === 0 && (
              <li className="day-task-empty">Пока нет задач на этот день</li>
            )}
            </ul>
          </div>
          {sidePanel}
          </div>
        ) : (
          <div className="day-timeline-layout">
            <div
              className="day-timeline-board"
              style={{
                "--timeline-height": `${timelineHeight}px`,
              }}
            >
              <div className="day-timeline-hours">
                {timelineHours.map((minute) => (
                  <div
                    key={minute}
                    className="day-timeline-hour-label"
                    style={{ top: `${minuteToTimelineY(minute)}px` }}
                  >
                    {splitExtendedMinutes(minute).clock}
                  </div>
                ))}
              </div>

              <div className="day-timeline-track">
                {timelineNowMarker && (
                  <div
                    className="day-timeline-now-marker"
                    style={{ "--now-marker-top": `${timelineNowMarker.top}px` }}
                    title={`Сейчас ${timelineNowMarker.label}`}
                    aria-hidden="true"
                  >
                    <span className="day-timeline-now-line" />
                    <span className="day-timeline-now-dot" />
                  </div>
                )}

                {timelineHours.map((minute) => (
                  <div
                    key={minute}
                    className="day-timeline-grid-line"
                    style={{ top: `${minuteToTimelineY(minute)}px` }}
                  />
                ))}

                {timelineDayBoundaries.map(({ minute, dayOffset }) => (
                  <div
                    key={`day-boundary-${minute}`}
                    className="day-timeline-midnight"
                    style={{ top: `${minuteToTimelineY(minute)}px` }}
                  >
                    <span>{formatTimelineBoundary(selectedDate, dayOffset)}</span>
                  </div>
                ))}

                {timelineTaskLayouts.map((item) => {
                  if (item.type === "group") {
                    const groupAllDone =
                      item.tasks.length > 0 &&
                      item.tasks.every((t) => t.status === 1);
                    const color = groupAllDone
                      ? "#aaaaaa"
                      : categories[item.tasks[0]?.category]?.color || "#A6A2D8";
                    const isExpanded = expandedTimelineGroupId === item.id;

                    return (
                      <article
                        key={item.id}
                        className={`day-timeline-task day-timeline-task--small-group${
                          isExpanded ? " day-timeline-task--expanded" : ""
                        }${groupAllDone ? " day-timeline-task--done" : ""}`}
                        style={{
                          top: `${Math.max(0, item.top)}px`,
                          height: `${item.height}px`,
                          background: isDarkTheme()
                            ? `color-mix(in srgb, ${color} 6%, var(--surface-secondary))`
                            : `linear-gradient(90deg, ${hexToRgba(color, 0.18)} 0%, ${hexToRgba(color, 0.08)} 100%)`,
                          ...(isDarkTheme() && {
                            borderTopColor: "var(--line)",
                            borderRightColor: "var(--line)",
                            borderBottomColor: "var(--line)",
                          }),
                          borderLeftColor: color,
                        }}
                      >
                        <div
                          className="day-timeline-icon"
                          style={{
                            color,
                            backgroundColor: hexToRgba(color, 0.14),
                          }}
                        >
                          <CategoryIcon name="checklist" />
                        </div>

                        <button
                          type="button"
                          className="day-timeline-group-toggle"
                          onClick={() =>
                            setExpandedTimelineGroupId((prev) =>
                              prev === item.id ? null : item.id
                            )
                          }
                          aria-label="Показать короткие задачи"
                          aria-expanded={isExpanded}
                        >
                          <DisclosureIcon open={isExpanded} />
                        </button>

                        <div className="day-timeline-task-content">
                          <div className="day-timeline-title">
                            Небольшие задачи
                          </div>
                          <div className="day-timeline-time">
                            {item.tasks.length} задачи · {formatPlanTime(item.startTime)} – {formatPlanTime(item.endTime)}
                          </div>
                        </div>

                        <div className="day-timeline-group-list" inert={!isExpanded}>
                            {item.tasks.map(renderSmallTaskRow)}
                        </div>
                      </article>
                    );
                  }

                  const { task, top, height, before, after } = item;
                  const color = categories[task.category]?.color || "#BBBBBB";
                  const isDone = task.status === 1;
                  const bgColor = isDone ? "#aaaaaa" : color;
                  const attachedTasks = [...before, ...after];
                  const isCompact =
                    attachedTasks.length === 0 && (task.duration_min || 0) <= 30;

                  return (
                    <article
                      key={task.id}
                      className={
                        "day-timeline-task" +
                        (isDone ? " day-timeline-task--done" : "") +
                        (task.has_time_conflict ? " day-timeline-task--conflict" : "") +
                        (attachedTasks.length > 0
                          ? " day-timeline-task--with-attached"
                          : "") +
                        (isCompact ? " day-timeline-task--compact" : "") +
                        (remindMode && !isDone ? " remind-pickable" : "") +
                        (remindMode && !isDone && task.remind_lead_min != null
                          ? " remind-picked"
                          : "")
                      }
                      style={{
                        top: `${Math.max(0, top)}px`,
                        height: `${height}px`,
                        background: isDarkTheme()
                          ? `color-mix(in srgb, ${bgColor} ${isDone ? 4 : 6}%, var(--surface-secondary))`
                          : `linear-gradient(90deg, ${hexToRgba(bgColor, isDone ? 0.14 : 0.2)} 0%, ${hexToRgba(bgColor, isDone ? 0.07 : 0.1)} 100%)`,
                        ...(isDarkTheme() && {
                          borderTopColor: "var(--line)",
                          borderRightColor: "var(--line)",
                          borderBottomColor: "var(--line)",
                        }),
                        borderLeftColor: isDone ? "#aaaaaa" : color,
                        cursor: "pointer",
                      }}
                      onClick={() =>
                        remindMode ? toggleTaskReminder(task) : cycleStatus(task)
                      }
                    >
                      <div
                        className="day-timeline-icon"
                        style={{ color: isDone ? "#aaaaaa" : color, backgroundColor: hexToRgba(bgColor, 0.14) }}
                      >
                        <CategoryIcon name={categories[task.category]?.icon || "tag"} />
                      </div>

                      <div className="day-timeline-task-content">
                        {before.map(renderTimelineAttachedItem)}

                        <div className="day-timeline-title">
                          {task.has_time_conflict && (
                            <span
                              className="day-timeline-conflict-mark"
                              title="Время задачи пересекается с предыдущей. Сдвиньте начало или измените время вручную."
                            >
                              ⚠
                            </span>
                          )}
                          {task.title}
                          <LessonTypeBadge type={task.schedule_lesson_type} />
                        </div>
                        <div className="day-timeline-time-row">
                          <span className="day-timeline-time">
                            {formatPlanTime(task.computed_start_time)}
                            {task.duration_min ? ` – ${formatPlanTime(task.computed_end_time)}` : ""}
                          </span>
                          {task.remind_lead_min != null && !isDone && (
                            <span
                              className="day-task-remind-ind"
                              title={`Напоминание за ${task.remind_lead_min} мин до начала`}
                            >
                              <BellIcon size={11} strokeWidth={2.2} />
                            </span>
                          )}
                          {!isTemplateMode && task.volume && (
                            <VolumeLogControl
                              volume={task.volume}
                              onSave={(done) => saveVolume(task.id, done)}
                            />
                          )}
                          {task.subtasks?.length > 0 && (
                            <button
                              type="button"
                              className="day-timeline-subtask-badge"
                              title="Подзадачи"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTimelineSubtaskTaskId(task.id);
                              }}
                            >
                              {task.subtasks.filter((s) => s.done).length}/{task.subtasks.length}
                            </button>
                          )}
                        </div>

                        {after.map(renderTimelineAttachedItem)}
                      </div>

                      <button
                        type="button"
                        className="day-timeline-menu"
                        aria-label={`Редактировать задачу ${task.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditModal(task);
                        }}
                      >
                        ✎
                      </button>
                    </article>
                  );
                })}

                {tasksLoaded && tasksWithComputedTime.length === 0 && (
                  <div className="day-timeline-empty">
                    Пока нет задач на этот день
                  </div>
                )}
              </div>
            </div>

            {sidePanel}
          </div>
        )}
      </div>

      {dragIndex !== null && (
        <div
          className={`day-task-trash${isTrashActive ? " day-task-trash--active" : ""}`}
          onDragEnter={onTrashDragOver}
          onDragOver={onTrashDragOver}
          onDragLeave={onTrashDragLeave}
          onDrop={onTrashDrop}
          role="button"
          aria-label="Удалить перетаскиваемые задачи"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6h18M9 6V4h6v2m-9 0 1 15h10l1-15M10 10v7m4-7v7" />
          </svg>
          <span>
            Перетащите сюда, чтобы удалить
          </span>
        </div>
      )}

      {subtaskModalTask && (() => {
        const stTask = subtaskModalTask;
        return (
          <div className="task-modal-backdrop" onClick={() => setTimelineSubtaskTaskId(null)}>
            <ModalDialog aria-labelledby="day-subtasks-title" className="task-modal task-modal--subtasks" onClick={(e) => e.stopPropagation()}>
              <h3 id="day-subtasks-title">{stTask.title}</h3>
              {actionNotice}
              <ul className="subtasks-list">
                {stTask.subtasks.map((s) => (
                  <li key={s.id} className="subtask-item">
                    <label>
                      <input
                        type="checkbox"
                        checked={!!s.done}
                        onChange={() => toggleSubtask(stTask, s)}
                      />
                      <span style={s.done ? { textDecoration: "line-through", color: "#aaa" } : {}}>
                        {s.title}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="secondary-btn"
                style={{ marginTop: 12 }}
                onClick={() => setTimelineSubtaskTaskId(null)}
              >
                Закрыть
              </button>
            </ModalDialog>
          </div>
        );
      })()}

      {isModalOpen && (
        <div className="task-modal-backdrop">
          <ModalDialog aria-labelledby="day-task-form-title" className="task-modal task-editor-modal">
            <div className="task-modal-heading">
              <h3 id="day-task-form-title">
                {editingTaskId === null
                  ? "Новая задача"
                  : "Редактировать задачу"}
              </h3>
              {!isTemplateMode && (
                <div className="task-remind-header">
                  <button
                    type="button"
                    role="switch"
                    className="task-remind-toggle"
                    aria-checked={form.remind}
                    aria-label="Напомнить"
                    title="Бот и колокольчик на сайте пришлют напоминание"
                    onClick={() => setForm((prev) => ({ ...prev, remind: !prev.remind }))}
                  >
                    <span className="task-remind-slider" aria-hidden="true">
                      <span className="task-remind-thumb" />
                    </span>
                    {!form.remind && <span className="task-remind-label">Напомнить</span>}
                  </button>
                  {form.remind && (
                    <span className="task-remind-lead-wrap">
                      за
                      <input
                        type="number"
                        aria-label="За сколько минут напомнить"
                        className="task-remind-lead"
                        min={0}
                        max={1440}
                        autoFocus
                        value={form.remind_lead}
                        onChange={(e) => setForm((prev) => ({ ...prev, remind_lead: e.target.value }))}
                      />
                      мин
                    </span>
                  )}
                </div>
              )}
            </div>

            <form onSubmit={handleSubmit} className="task-modal-form">
              <label>
                Название
                <input
                  name="title"
                  type="text"
                  value={form.title}
                  onChange={handleFormChange}
                  placeholder="Что нужно сделать"
                />
              </label>

              <div className="time-mode-toggle">
                <button
                  type="button"
                  className={`time-mode-btn${timeMode === "duration" ? " time-mode-btn--active" : ""}`}
                  onClick={() => { setTimeMode("duration"); setFormError(null); }}
                >
                  Длительность
                </button>
                <button
                  type="button"
                  className={`time-mode-btn${timeMode === "range" ? " time-mode-btn--active" : ""}`}
                  onClick={() => { setTimeMode("range"); setFormError(null); }}
                >
                  Начало–Конец
                </button>
              </div>

              {timeMode === "duration" ? (
                <div className="task-duration-field">
                  <label htmlFor="task-duration-hours">Длительность (ЧЧ:ММ)</label>
                  <DurationInput
                    id="task-duration-hours"
                    name="duration"
                    value={form.duration}
                    onValueChange={(duration) => {
                      setForm((prev) => ({ ...prev, duration }));
                      setFormError(null);
                    }}
                  />
                </div>
              ) : (
                <div className="time-range-row">
                  <label>
                    Начало
                    <input
                      name="start_time"
                      type="time"
                      value={form.start_time}
                      onChange={handleFormChange}
                    />
                  </label>
                  <label>
                    Конец
                    <input
                      name="end_time"
                      type="time"
                      value={form.end_time}
                      onChange={handleFormChange}
                    />
                  </label>
                </div>
              )}

              {formTimePreview?.crossesMidnight && !formTimePreview.exceedsLimit && (
                <div className="task-time-warning" role="status">
                  <strong>Задача закончится на следующий день.</strong>{" "}
                  Интервал будет сохранён как{" "}
                  {formatPlanTime(formTimePreview.start)} – {formatPlanTime(formTimePreview.end)},
                  а задача останется в текущем плане.
                </div>
              )}

              {formTimePreview?.nextDayConflicts.length > 0 && (
                <div className="task-time-warning task-time-warning--overlap" role="status">
                  На это время в плане на {formatFollowingDayLabel(selectedDate)} уже есть:{" "}
                  {formTimePreview.nextDayConflicts.map((task) => `«${task.title}»`).join(", ")}.
                  Сохранение разрешено — задачи не будут изменены.
                </div>
              )}

              <label>
                Приоритет
                <PrioritySelect
                  value={form.priority}
                  onChange={(newPriority) =>
                    setForm((prev) => ({
                      ...prev,
                      priority: newPriority,
                    }))
                  }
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
                        e.preventDefault();
                        addSubtaskToForm();
                      }
                    }}
                  />
                  <button type="button" aria-label="Добавить подзадачу" onClick={addSubtaskToForm}>
                    +
                  </button>
                </div>

                {form.subtasks.length > 0 && (
                  <ul className="subtasks-form-list">
                    {form.subtasks.map((s) => (
                      <li key={s.id}>
                        <span className="subtasks-form-text">{s.title}</span>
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

              {formError && (
                <p className="form-error-banner" role="alert">{formError}</p>
              )}

              <div className="task-modal-buttons">
                <button type="submit" className="primary-btn" disabled={isSaving}>
                  {isSaving
                    ? "Сохраняю…"
                    : editingTaskId === null
                    ? "Добавить"
                    : "Сохранить"}
                </button>

                <button
                  type="button"
                  className="secondary-btn"
                  onClick={closeModal}
                >
                  Отмена
                </button>
              </div>
            </form>
          </ModalDialog>
        </div>
      )}

      {conflictState && (
        <div className="task-modal-backdrop">
          <ModalDialog aria-labelledby="day-conflict-title" className="task-modal">
            <h3 id="day-conflict-title">Конфликт времени</h3>
            <p className="conflict-modal-text">
              Задача <strong>«{conflictState.conflictTask.title}»</strong> зафиксирована на{" "}
              <strong>
                {formatPlanTime(
                  clockAndDayOffsetToMinutes(
                    conflictState.conflictTask.start_time,
                    conflictState.conflictTask.start_day_offset
                  )
                )}
              </strong>. Новая задача займёт это
              время, и начало зафиксированной задачи сдвинется на{" "}
              <strong>
                {formatPlanTime(
                  clockAndDayOffsetToMinutes(
                    conflictState.newFixedStart,
                    conflictState.newFixedStartDayOffset
                  )
                )}
              </strong>.
            </p>
            <div className="task-modal-buttons">
              <button type="button" className="primary-btn" onClick={handleForceSubmit}>
                Добавить (сдвинет задачу)
              </button>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => { setConflictState(null); setIsModalOpen(true); }}
              >
                Отмена
              </button>
            </div>
          </ModalDialog>
        </div>
      )}

      {isSaveTemplateOpen && (
        <div
          className="task-modal-backdrop"
          onClick={() => setIsSaveTemplateOpen(false)}
        >
          <ModalDialog aria-labelledby="day-save-template-title" className="task-modal save-template-modal" onClick={(e) => e.stopPropagation()}>
            <h3 id="day-save-template-title" className="save-template-title">Сохранить шаблон</h3>

            <div className="save-template-field">
              <label className="save-template-label" htmlFor="day-template-name">Название</label>
              <input
                id="day-template-name"
                type="text"
                className="save-template-input"
                placeholder="Например, Учёба + спорт"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                autoFocus
              />
            </div>

            <div className="save-template-field">
              <label className="save-template-label">Цвет</label>
              <div className="category-color-palette save-template-palette" role="group" aria-label="Цвет шаблона">
                {TEMPLATE_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={"category-color-swatch" + (templateColor === color ? " category-color-swatch--active" : "")}
                    style={{ "--swatch-color": color }}
                    onClick={() => setTemplateColor(color)}
                    title={color}
                    aria-label={`Цвет ${color}`}
                    aria-pressed={templateColor === color}
                  />
                ))}
              </div>
            </div>

            {saveTemplateError && (
              <p className="form-error-banner" role="alert">{saveTemplateError}</p>
            )}

            <div className="task-modal-buttons">
              <button
                type="button"
                className="primary-btn"
                disabled={!templateName.trim() || isTemplateSaving}
                onClick={async () => {
                  if (!templateName.trim() || isTemplateSaving) return;

                  setSaveTemplateError("");
                  setIsTemplateSaving(true);
                  try {
                    await createDayTemplate({
                      name: templateName,
                      color: templateColor,
                      tasks: buildTemplateFromTasks(),
                    });
                    setIsSaveTemplateOpen(false);
                    setTemplateName("");
                    setTemplateColor("#9B7BE8");
                  } catch (e) {
                    console.error(e);
                    setSaveTemplateError(errorText(e, "Не удалось сохранить шаблон."));
                  } finally {
                    setIsTemplateSaving(false);
                  }
                }}
              >
                Сохранить
              </button>

              <button
                type="button"
                className="secondary-btn"
                onClick={() => setIsSaveTemplateOpen(false)}
              >
                Отмена
              </button>
            </div>
          </ModalDialog>
        </div>
      )}

      {isApplyTemplateOpen && (
        <div
          className="task-modal-backdrop"
          onClick={() => { setIsApplyTemplateOpen(false); setEditingTemplateId(null); setApplyTemplateError(""); }}
        >
          <ModalDialog aria-labelledby="day-templates-title" className="task-modal apply-template-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ui-modal-heading"><h3 id="day-templates-title" className="save-template-title">Шаблоны дня</h3>
              <button type="button" className="secondary-btn" onClick={() => { setIsApplyTemplateOpen(false); setEditingTemplateId(null); setApplyTemplateError(""); }}>Закрыть</button></div>
            {applyTemplateError && (
              <p className="form-error-banner" role="alert">{applyTemplateError}</p>
            )}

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
                      onClick={() => applyTemplateWithCheck(tpl)}
                    >
                      Применить
                    </button>

                    <button
                      type="button"
                      className="template-edit-btn"
                      aria-label={`Редактировать шаблон ${tpl.name}`}
                      title="Редактировать шаблон (задачи, название, цвет, начало дня)"
                      onClick={() => enterTemplateEdit(tpl)}
                    >
                      ✎
                    </button>

                    <button
                      type="button"
                      className="template-delete-btn"
                      aria-label={`Удалить шаблон ${tpl.name}`}
                      onClick={async () => {
                        const ok = window.confirm(
                          `Удалить шаблон "${tpl.name}"?`
                        );
                        if (!ok) return;

                        setApplyTemplateError("");
                        try {
                          await deleteDayTemplate(tpl.id);
                          setTemplates((prev) =>
                            prev.filter((item) => item.id !== tpl.id)
                          );
                        } catch (e) {
                          console.error(e);
                          setApplyTemplateError(errorText(e, "Не удалось удалить шаблон."));
                        }
                      }}
                    >
                      ×
                    </button>
                  </div>
                </li>
              ))}
            </ul>

            {templates.length === 0 && (
              <div className="day-task-empty">
                Сохрани шаблон дня и используй его для похожих планов
              </div>
            )}
          </ModalDialog>
        </div>
      )}

      {templateOverflowConfirm && (
        <div
          className="task-modal-backdrop"
          onClick={() => setTemplateOverflowConfirm(null)}
        >
          <ModalDialog aria-labelledby="day-overflow-title" className="task-modal" onClick={(e) => e.stopPropagation()}>
            <h3 id="day-overflow-title">Расписание выйдет за полночь</h3>
            <p className="conflict-modal-text">
              После применения шаблона{" "}
              <strong>«{templateOverflowConfirm.tpl.name}»</strong> расписание
              закончится в <strong>{templateOverflowConfirm.endTime}</strong> —
              это уже за границей выбранного дня. Всё равно применить?
            </p>
            <div className="task-modal-buttons">
              <button
                type="button"
                className="primary-btn"
                onClick={() =>
                  applyTemplateWithCheck(templateOverflowConfirm.tpl, true)
                }
              >
                Применить
              </button>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setTemplateOverflowConfirm(null)}
              >
                Отмена
              </button>
            </div>
          </ModalDialog>
        </div>
      )}

      {isImportWeekOpen && (
        <div className="task-modal-backdrop" onClick={closeImportWeekModal}>
          <ModalDialog
            aria-labelledby="day-import-title"
            className="task-modal week-import-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="day-import-title">Импорт из плана на неделю</h3>

            {importLoading && <div className="day-task-empty">Загрузка...</div>}

            {!importLoading && weekImportCandidates.length === 0 && (
              <div className="day-task-empty">
                Подходящих задач из недели для этого дня нет
              </div>
            )}

            {!importLoading && weekImportCandidates.length > 0 && (
              <div className="week-import-list">
                {upcomingImportCandidates.length > 0 && (
                  <>
                    <div className="week-import-section-title">Предстоит выполнить</div>

                    {upcomingImportCandidates.map((item) => {
                      const key = makeImportKey(item);
                      const checked = selectedImportItems.includes(key);

                      return (
                        <label key={key} className="week-import-item">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleImportItem(item)}
                          />

                          <div className="week-import-item-content">
                            <div className="week-import-item-top">
                              <span className="week-import-item-title">{item.title}</span>

                              <span className="week-import-item-day">
                                {formatImportCandidateDate(item)}
                              </span>
                            </div>

                            <div className="week-import-item-meta">
                              {item.category && (
                                <span className="day-task-category" title={categories[item.category]?.title || item.category}>
                                  #{categories[item.category]?.title || item.category}
                                </span>
                              )}

                              {item.important && (
                                <span className="tag tag-important">важно</span>
                              )}

                              {item.task_type === "recurring" && (
                                <span className="tag tag-light">повтор</span>
                              )}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </>
                )}

                {overdueImportCandidates.length > 0 && (
                  <>
                    <div className="week-import-section-title week-import-section-title--overdue">
                      Невыполненные
                    </div>

                    {overdueImportCandidates.map((item) => {
                      const key = makeImportKey(item);
                      const checked = selectedImportItems.includes(key);

                      return (
                        <label
                          key={key}
                          className="week-import-item week-import-item--overdue"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleImportItem(item)}
                          />

                          <div className="week-import-item-content">
                            <div className="week-import-item-top">
                              <span className="week-import-item-title">{item.title}</span>

                              <span className="week-import-item-day">
                                {formatImportCandidateDate(item)}
                              </span>
                            </div>

                            <div className="week-import-item-meta">
                              {item.category && (
                                <span className="day-task-category" title={categories[item.category]?.title || item.category}>
                                  #{categories[item.category]?.title || item.category}
                                </span>
                              )}

                              {item.important && (
                                <span className="tag tag-important">важно</span>
                              )}

                              <span className="tag tag-overdue">просрочено</span>
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </>
                )}
              </div>
            )}

            {importError && (
              <p className="form-error-banner" role="alert">{importError}</p>
            )}

            <div className="task-modal-buttons">
              <button
                type="button"
                className="primary-btn"
                onClick={submitImportWeekTasks}
                disabled={selectedImportItems.length === 0 || isImporting}
              >
                Импортировать
              </button>

              <button
                type="button"
                className="secondary-btn"
                onClick={closeImportWeekModal}
              >
                Отмена
              </button>
            </div>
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
    </div>
  );
}
