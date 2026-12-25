import {
  useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from "react";
import { fetchGoalsWeekGrid } from "../../../api/goals";
import { fetchWeekTasks } from "../../../api/tasks";
import { addDays, formatLocalDate, getMonday } from "../../../utils/dates";
import { getWeekDays } from "./weekDates";
import createWeekStore, { onChangesSaved } from "./weekStore";
import { templateTaskToWeekTask } from "./weekTemplates";

/**
 * То, что показывает календарь: задачи и цели недели или — в режиме шаблона —
 * локальные задачи шаблона, разложенные по датам этой же недели.
 */
export default function useWeekView(initialDate) {
  const [weekStart, setWeekStart] = useState(() => getMonday(initialDate));
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [goalRows, setGoalRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tasksError, setTasksError] = useState(false);
  const [goalRowsError, setGoalRowsError] = useState(false);

  const week = formatLocalDate(weekStart);
  const [store] = useState(() => createWeekStore(week));
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks);
  const weekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const isTemplateMode = !!editingTemplate;
  // Синтетические id для локальных задач шаблона (отрицательные).
  const localTaskIdRef = useRef(-1);

  // Ответ запроса, начатого в другом виде, применять нельзя — он подменил бы
  // чужие задачи.
  const viewKey = editingTemplate ? `template:${editingTemplate.id}` : week;
  const viewKeyRef = useRef(viewKey);
  const tasksRequestRef = useRef(0);
  const goalRowsRequestRef = useRef(0);

  useLayoutEffect(() => {
    viewKeyRef.current = viewKey;
  }, [viewKey]);

  // Показан ли ещё тот вид, в котором началось действие.
  function isOnScreen() {
    return viewKeyRef.current === viewKey;
  }

  // isQuiet — неделя уже на экране, надпись «Загрузка» под ней только мигала бы.
  async function loadTasks({ isQuiet = false } = {}) {
    if (viewKeyRef.current !== week) return;
    const request = ++tasksRequestRef.current;
    const startedAt = store.startLoad();
    const isStale = () => viewKeyRef.current !== week || tasksRequestRef.current !== request;

    if (!isQuiet) setLoading(true);
    try {
      const data = await fetchWeekTasks(week);
      if (isStale()) return;
      store.load(Array.isArray(data) ? data : [], startedAt);
      setTasksError(false);
    } catch (e) {
      console.error(e);
      if (!isStale()) setTasksError(true);
    } finally {
      if (!isStale()) setLoading(false);
    }
  }

  async function loadGoalRows() {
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

  function reload() {
    loadTasks();
    loadGoalRows();
  }

  const loadShownWeek = useEffectEvent(reload);

  useEffect(() => {
    if (isTemplateMode) return; // в режиме шаблона задачи засеяны локально
    loadShownWeek();
  }, [weekStart, isTemplateMode]);

  // Все изменения ушли: сверяемся с сервером, он мог поправить больше, чем мы показали.
  const reloadAfterChanges = useEffectEvent(() => {
    if (!isTemplateMode) loadTasks({ isQuiet: true });
  });

  useEffect(() => onChangesSaved(() => reloadAfterChanges()), []);

  // Перед показом другой недели: задачи прежней не должны остаться под новым
  // заголовком, если загрузка затянется или не удастся.
  function clear(nextWeek) {
    store.show(nextWeek);
    setGoalRows([]);
    setTasksError(false);
    setGoalRowsError(false);
    setLoading(true);
  }

  function goToWeek(offset) {
    const nextStart = addDays(weekStart, offset * 7);
    clear(formatLocalDate(nextStart));
    setWeekStart(nextStart);
  }

  function nextLocalTaskId() {
    return localTaskIdRef.current--;
  }

  function openTemplate(template) {
    localTaskIdRef.current = -1;
    setEditingTemplate(template);
    store.show(null, (template.tasks || []).map((task, orderIndex) =>
      templateTaskToWeekTask(task, weekStart, { id: nextLocalTaskId(), orderIndex })
    ));
    setTasksError(false);
    setGoalRowsError(false);
    setLoading(false); // незавершённая загрузка недели уже не относится к экрану
  }

  function closeTemplate() {
    clear(week);
    setEditingTemplate(null); // эффект перезагрузит реальную неделю
  }

  return {
    weekStart, week, weekDays, goToWeek,
    store, tasks, goalRows, loading, tasksError, goalRowsError,
    loadTasks, loadGoalRows, reload, isOnScreen,
    editingTemplate, isTemplateMode, openTemplate, closeTemplate, nextLocalTaskId,
  };
}

// Вернулись на вкладку — обновляем список (задачи могли добавиться через бота).
export function useReloadOnReturn({ reload, isTemplateMode }, isPaused) {
  const onVisible = useEffectEvent(() => {
    if (document.visibilityState !== "visible" || isTemplateMode || isPaused) return;
    reload();
  });

  useEffect(() => {
    const handler = () => onVisible();
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  }, []);
}
