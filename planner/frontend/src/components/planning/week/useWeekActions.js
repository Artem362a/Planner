import { toggleGoalDayItem, toggleGoalWeekItem } from "../../../api/goals";
import {
  createWeekTask,
  deleteWeekTask,
  logWeekTaskVolume,
  moveWeekTaskDay,
  reorderWeekTasks,
  setWeekTaskDates,
  setWeekTaskDayStatus,
  setWeekTaskRepeatDays,
  setWeekTaskStatus,
  setWeekTaskWeekStatus,
  updateWeekTask,
} from "../../../api/tasks";
import { reportChangeFailure } from "./changeFailures";
import { applyDragChange } from "./weekDrag";
import {
  isRecurring,
  isWeekTaskDone,
  mergeSavedVolume,
  mergeSavedWeekTask,
  replaceTask,
  scheduledDayIndexes,
  withTaskOrder,
} from "./weekTasks";

/**
 * Действия с задачами и целями календаря. Изменения задач идут через очередь
 * view.store: видны сразу, уходят по одному. В режиме шаблона всё локально.
 */
export default function useWeekActions(view) {
  const { store, week, weekStart, weekDays, isTemplateMode } = view;

  // change — что станет с задачей; send получает её уже с сохранёнными датами.
  function changeTask(task, { change = (t) => t, send, merge = mergeSavedWeekTask }) {
    const apply = (tasks) => replaceTask(tasks, task.id, change);
    if (isTemplateMode) return store.edit(apply);
    return store.push({
      taskId: task.id,
      task: store.find(task.id) ?? task,
      week,
      apply,
      send,
      settle: (tasks, saved) => replaceTask(tasks, task.id, (t) => (saved ? merge(t, saved) : change(t))),
    });
  }

  async function reportFailureOf(name, action, fallback) {
    try {
      await action();
    } catch (e) {
      reportChangeFailure(name, e, fallback);
    }
  }

  async function createTask(body) {
    if (isTemplateMode) {
      const id = view.nextLocalTaskId();
      store.edit((tasks) => [...tasks, { id, order_index: tasks.length, ...body }]);
      return;
    }
    await store.push({
      week,
      apply: (tasks) => tasks,
      send: () => createWeekTask(body),
      timeoutText: "Сервер не ответил вовремя. Задача могла создаться — проверь список, прежде чем сохранять снова",
      settle: (tasks, created) => [...tasks.filter((t) => t.id !== created.id), created],
    });
  }

  // toBody(task) собирает поля формы поверх задачи, какой она будет к отправке.
  async function updateTask(task, toBody) {
    await changeTask(task, {
      change: isTemplateMode ? (t) => ({ ...t, ...toBody(t) }) : undefined,
      send: (current) => updateWeekTask(task.id, { ...current, ...toBody(current) }),
    });
  }

  function setDayStatuses(task, dates, done) {
    return { ...task, day_status: { ...task.day_status, ...Object.fromEntries(dates.map((date) => [date, done])) } };
  }

  // Recurring: отметка по названию закрывает/открывает все дни этой недели разом.
  // Остановка повтора (status=1) — отдельная кнопка в окне редактирования.
  function toggleWeek(task) {
    const done = isWeekTaskDone(task, weekDays) ? 0 : 1;
    const dates = scheduledDayIndexes(task, weekDays).map((index) => weekDays[index].str);
    return changeTask(task, {
      change: (t) => setDayStatuses(t, dates, done),
      send: () => setWeekTaskWeekStatus(task.id, week, done),
    });
  }

  function toggleStatus(task) {
    const done = Number(task.status) === 1 ? 0 : 1;
    return changeTask(task, {
      change: (t) => ({ ...t, status: done }),
      send: () => setWeekTaskStatus(task.id, done, week),
    });
  }

  function toggleTask(shown) {
    const task = store.find(shown.id) ?? shown;
    const isWholeWeek = isRecurring(task) && Number(task.status) !== 1;
    return reportFailureOf(
      task.name,
      () => (isWholeWeek ? toggleWeek(task) : toggleStatus(task)),
      "Не удалось отметить задачу"
    );
  }

  // Клик по полоске повторяющейся задачи — только день под курсором.
  function toggleDay(task, dayIndex) {
    const date = weekDays[dayIndex].str;
    const done = task.day_status?.[date] === 1 ? 0 : 1;
    return reportFailureOf(task.name, () => changeTask(task, {
      change: (t) => setDayStatuses(t, [date], done),
      send: () => setWeekTaskDayStatus(task.id, date, done),
    }), "Не удалось отметить день");
  }

  // task — задача с уже сохранёнными датами: их сверит сервер.
  function sendDrop(task, drop) {
    const toDate = (day) => weekDays[day].str;
    if (drop.type === "day") {
      return moveWeekTaskDay(task.id, { from_day: toDate(drop.from), to_day: toDate(drop.to), week_start: week });
    }
    if (drop.type === "repeat") {
      return setWeekTaskRepeatDays(task.id, {
        add: drop.add.map(toDate), remove: drop.remove.map(toDate), week_start: week,
      });
    }
    return setWeekTaskDates(task.id, {
      start_date: drop.start_date,
      end_date: drop.end_date,
      from_start_date: task.start_date,
      from_end_date: task.end_date,
      week_start: week,
    });
  }

  // drop — результат dragChange: новые даты, перенос дня повтора или его новые дни.
  function moveTask(task, drop) {
    return reportFailureOf(task.name, () => changeTask(task, {
      change: (t) => applyDragChange(t, drop, weekStart),
      send: (current) => sendDrop(current, drop),
    }), drop.type === "repeat" ? "Не удалось изменить дни задачи" : "Не удалось перенести задачу");
  }

  function deleteTask(task) {
    const apply = (tasks) => tasks.filter((t) => t.id !== task.id);
    return reportFailureOf(
      task.name,
      () => (isTemplateMode
        ? store.edit(apply)
        : store.push({ taskId: task.id, task, week, apply, send: () => deleteWeekTask(task.id) })),
      "Не удалось удалить задачу"
    );
  }

  function saveOrder(taskIds) {
    const order = new Map(taskIds.map((id, index) => [id, index]));
    const apply = (tasks) => withTaskOrder(tasks, order);
    return reportFailureOf(
      null,
      () => (isTemplateMode
        ? store.edit(apply)
        : store.push({ week, apply, send: () => reorderWeekTasks(taskIds) })),
      "Не удалось сохранить порядок задач"
    );
  }

  async function saveVolume(task, dateStr, amount) {
    await changeTask(task, {
      send: () => logWeekTaskVolume(task.id, dateStr, amount),
      merge: mergeSavedVolume,
    });
  }

  // Отметить/снять отметку цели в конкретный день недели. Тип маркера решает,
  // какую ручку дёргать; после — перечитываем строки целей.
  async function toggleGoalMarker(row, marker) {
    try {
      if (marker.kind === "recurring") {
        await toggleGoalDayItem({ goal_id: row.goal_id, stage_id: null, day: marker.date });
      } else {
        const isStage = marker.kind === "stage";
        await toggleGoalWeekItem({
          kind: isStage ? "stage" : "goal",
          goal_id: row.goal_id,
          stage_id: isStage ? marker.stage_id : null,
          week_start: week,
        });
      }
      await view.loadGoalRows();
    } catch (e) {
      reportChangeFailure(row.title, e, "Не удалось отметить цель");
    }
  }

  return {
    createTask, updateTask, toggleTask, toggleDay, moveTask, deleteTask, saveOrder, saveVolume, toggleGoalMarker,
  };
}
