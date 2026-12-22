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
import WeekTaskBar from "../../components/planning/week/WeekTaskBar";
import { hexToRgba } from "../../components/planning/week/weekTaskBars";
import {
  WEEK_DAY_LABELS,
  addDays,
  formatLocalDate,
  formatWeekLabel,
  getMonday,
  getWeekDays,
  parseLocalDate,
} from "../../components/planning/week/weekDates";
import {
  emptyTaskForm,
  formToTaskBody,
  pickRangeDay,
  taskToForm,
  toggleRepeatDay,
} from "../../components/planning/week/weekTaskForm";
import {
  categoriesArrayToMap,
  getDefaultCategoryKey,
  hasVolumeGoal,
  isTaskOverdue,
  isWeekTaskDone,
  mergeSavedWeekTask,
  orderAfterDrag,
  sortWeekTasks,
  volumeDayIndexes,
} from "../../components/planning/week/weekTasks";
import {
  TEMPLATE_COLORS,
  templateTaskToWeekTask,
  weekTaskToTemplateTask,
} from "../../components/planning/week/weekTemplates";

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

  const [form, setForm] = useState(() => emptyTaskForm());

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

  function goToWeek(offset) {
    clearWeek();
    setWeekStart(addDays(weekStart, offset * 7));
  }

  const weekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);

  const sortedTasks = useMemo(
    () => sortWeekTasks(tasks, categories, weekDays),
    [tasks, categories, weekDays]
  );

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
      await createWeekTemplate({
        name: templateName.trim(),
        color: templateColor,
        tasks: sortedTasks.map((task) => weekTaskToTemplateTask(task, weekStart)),
      });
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

  function enterTemplateEdit(template) {
    weekTplTaskIdRef.current = -1;
    setEditingTpl(template);
    setEditTplName(template.name);
    setEditTplColor(template.color || TEMPLATE_COLORS[0]);
    setTasks((template.tasks || []).map((task, orderIndex) =>
      templateTaskToWeekTask(task, weekStart, { id: weekTplTaskIdRef.current--, orderIndex })
    ));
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
    setActionError("");
    try {
      setIsSaving(true);
      const updated = await updateWeekTemplate(editingTpl.id, {
        name: editTplName.trim() || editingTpl.name,
        color: editTplColor,
        tasks: tasks.map((task) => ({
          ...weekTaskToTemplateTask(task, weekStart),
          status: 0, // отметки, поставленные при правке, в шаблон не попадают
        })),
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
    setForm(emptyTaskForm(getDefaultCategoryKey(categories)));
    setActionError("");
    setNewSubtaskTitle("");
    setIsModalOpen(true);
  }

  function openEditModal(task) {
    setEditingTask(task);
    setForm(taskToForm(task, weekStart, getDefaultCategoryKey(categories)));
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

  async function handleSubmit(e) {
    e.preventDefault();
    if (isSaving) return;
    if (!form.name.trim()) return;

    const body = formToTaskBody(form, weekStart, editingTask);

    setActionError("");
    try {
      setIsSaving(true);
      if (!editingTask) {
        const created = await persistCreate(body);
        if (viewKeyRef.current === viewKey) setTasks((prev) => [...prev, created]);
      } else {
        const updated = await persistUpdate(editingTask.id, {
          ...editingTask,
          ...body,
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

  // Клик по полоске — день под курсором, по названию — сегодня (или ближайший день задачи).
  function openVolumeEdit(task, event, fromBar) {
    const track = event.currentTarget
      .closest(".week-grid-row")
      ?.querySelector(".week-grid-days-track");
    const allowed = volumeDayIndexes(task, weekDays);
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

  function handleDragStart(taskId) {
    orderBeforeDragRef.current = new Map(tasks.map((task) => [task.id, task.order_index]));
    setDragTaskId(taskId);
  }

  function handleDragOver(e, overTaskId) {
    e.preventDefault();

    if (dragTaskId === null || dragTaskId === overTaskId) return;

    const nextOrder = orderAfterDrag(sortedTasks, dragTaskId, overTaskId, weekDays);
    if (!nextOrder) return;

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
                    onClick={() => goToWeek(-1)}
                    disabled={isTemplateMode}
                    aria-label="Предыдущая неделя"
                  >
                    <ChevronIcon direction="left" size={18} />
                  </button>

                  <h2 className="week-period-label">{formatWeekLabel(weekStart)}</h2>

                  <button
                    type="button"
                    className="week-nav-btn"
                    onClick={() => goToWeek(1)}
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

                    {weekDays.map(({ date, str }) => (
                      <div
                        key={str}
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
                      const color = categories[t.category]?.color || "#dcdcff";
                      const overdue = !isTemplateMode && isTaskOverdue(t);
                      const done = isWeekTaskDone(t, weekDays);
                      const hasVolume = hasVolumeGoal(t);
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

                            <WeekTaskBar
                              task={t}
                              weekDays={weekDays}
                              color={color}
                              overdue={overdue}
                              onClick={onRowOpen(true)}
                            />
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
                                  onChange={() => setForm((prev) => pickRangeDay(prev, index))}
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
                                  onChange={() => setForm((prev) => toggleRepeatDay(prev, index))}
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
