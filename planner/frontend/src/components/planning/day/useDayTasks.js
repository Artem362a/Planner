import { useCallback, useEffect, useRef, useState } from "react";
import {
  createDayTask,
  deleteDayTask,
  fetchDayTasks,
  reorderDayTasks,
  updateDayTask,
} from "../../../api/tasks";
import { templateToDayTasks } from "./templates/templateTasks";
import { useResetOnChange } from "./useResetOnChange";
import { useTaskChanges } from "./useTaskChanges";

/**
 * Задачи дня или редактируемого шаблона. Дневные живут на сервере, задачи
 * шаблона — только здесь, поэтому в режиме шаблона запросов нет.
 */
export function useDayTasks({ dayString, isTemplateMode, viewRef, viewKey }) {
  // Строки с сервера; на экран идут tasks — с правками, которые ещё сохраняются.
  const [taskRows, setTasks] = useState([]);
  const { tasks, change: changeTask, enqueue } = useTaskChanges(taskRows, setTasks);
  // Загрузились ли задачи того, что на экране: до этого день нельзя назвать пустым.
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [tasksLoadFailed, setTasksLoadFailed] = useState(false);
  const requestRef = useRef(0);
  // Обновление, пропущенное во время правки (см. useTaskRefresh).
  const missedRefreshRef = useRef(false);
  // Счётчик синтетических id для локальных задач шаблона (отрицательные, чтобы
  // не пересекаться с серверными).
  const templateTaskIdRef = useRef(-1);

  useResetOnChange(viewKey, () => {
    if (isTemplateMode) return; // задачи шаблона уже засеяны showTemplate
    setTasks([]);
    setTasksLoaded(false);
    setTasksLoadFailed(false);
  });

  const loadTasks = useCallback(() => {
    const view = viewRef.current;
    if (view.day !== dayString) return Promise.resolve();
    missedRefreshRef.current = false;
    requestRef.current += 1;
    const request = requestRef.current;
    const isCurrent = () => viewRef.current === view && requestRef.current === request;
    return fetchDayTasks(dayString)
      .then((items) => {
        if (!isCurrent()) return;
        setTasks(items);
        setTasksLoaded(true);
        setTasksLoadFailed(false);
      })
      .catch((err) => {
        console.error(err);
        if (isCurrent()) setTasksLoadFailed(true);
      });
  }, [dayString, viewRef]);

  useEffect(() => {
    if (!isTemplateMode) loadTasks();
  }, [loadTasks, isTemplateMode]);

  const showTemplate = (template) => {
    templateTaskIdRef.current = -1;
    viewRef.current = { day: null };
    setTasks(templateToDayTasks(template, () => templateTaskIdRef.current--));
    setTasksLoaded(true);
    setTasksLoadFailed(false);
  };

  /** Место задачи при применении шаблона: "start", "end" или null. */
  const setPlacement = (id, placement) =>
    setTasks((rows) => rows.map((row) => (row.id === id ? { ...row, placement } : row)));

  const createTask = async (body) => {
    if (!isTemplateMode) return await createDayTask(dayString, body);
    return {
      id: templateTaskIdRef.current--,
      status: 0,
      order_index: tasks.length,
      subtasks: [],
      ...body,
    };
  };
  const updateTask = async (id, body) => {
    if (!isTemplateMode) return await updateDayTask(dayString, id, body);
    return { ...tasks.find((task) => task.id === id), ...body, id };
  };
  const deleteTask = async (id) => {
    if (!isTemplateMode) await enqueue(id, () => deleteDayTask(dayString, id));
  };
  const reorderTasks = async (ids) => {
    if (!isTemplateMode) await reorderDayTasks(dayString, ids);
  };

  return {
    taskRows,
    tasks,
    setTasks,
    tasksLoaded,
    tasksLoadFailed,
    loadTasks,
    missedRefreshRef,
    showTemplate,
    setPlacement,
    changeTask,
    enqueue,
    createTask,
    updateTask,
    deleteTask,
    reorderTasks,
  };
}
