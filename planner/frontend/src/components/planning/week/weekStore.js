import { parseLocalDate } from "../../../utils/dates";
import { taskRange, visibleRange } from "./weekDrag";
import { mergeSavedWeekTask } from "./weekTasks";

const REQUEST_TIMEOUT_MS = 30_000;
const TIMEOUT_TEXT = "Сервер не ответил вовремя — попробуй ещё раз";

const isInWeek = (task, week) => !!visibleRange(taskRange(task, parseLocalDate(week)));

// Общие для всех очередей: страницу могли закрыть и открыть снова, пока прежняя
// ещё дописывает, — неделю на экране обновляем и после неё.
const savedListeners = new Set();

/** listener зовут, когда очередь опустела и неделю пора сверить с сервером. */
export function onChangesSaved(listener) {
  savedListeners.add(listener);
  return () => savedListeners.delete(listener);
}

function notifySaved() {
  savedListeners.forEach((listener) => listener());
}

// Зависший запрос не должен держать остальные. Но до сервера он мог и дойти,
// поэтому запоздалый ответ — повод перечитать неделю.
function withTimeout(request, timeoutText = TIMEOUT_TEXT) {
  return new Promise((resolve, reject) => {
    let isLate = false;
    const timer = setTimeout(() => {
      isLate = true;
      reject(new Error(timeoutText));
    }, REQUEST_TIMEOUT_MS);

    Promise.resolve(request).then(resolve, reject).finally(() => {
      clearTimeout(timer);
      if (isLate) notifySaved();
    });
  });
}

/**
 * Задачи календаря и очередь их изменений.
 *
 * На экране — последний ответ сервера, поверх которого наложены изменения,
 * которых в нём ещё может не быть: ждущие отправки, отправленные и уже
 * подтверждённые после того, как этот ответ запросили. Поэтому опоздавшая
 * перезагрузка ничего не откатывает, а отказ достаточно выкинуть из списка.
 *
 * Запросы уходят строго по одному, даже если неделю уже сменили. Закрыть вкладку,
 * пока они не ушли, браузер даст только после вопроса.
 *
 * Изменение: { taskId, task, week, apply(tasks), send(task), settle(tasks, saved), timeoutText }.
 * apply меняет список сразу и должен давать то же при повторном наложении;
 * settle — точный ответ сервера, он посчитан для недели week и на других не нужен.
 * timeoutText — что сказать, если ответа нет, а повторять запрос вслепую нельзя.
 */
export default function createWeekStore(initialWeek) {
  let week = initialWeek; // null — на экране шаблон, он весь локальный
  let loaded = [];
  let changes = [];
  let tasks = loaded;
  let clock = 0;
  let isSending = false;
  const listeners = new Set();

  // Без токена (вышли, сессия истекла) сохранять уже нечего — уходим без вопроса.
  // Функция у каждой очереди своя: одну на всех сняла бы первая же опустевшая.
  function warnBeforeClosing(event) {
    if (localStorage.getItem("access_token")) event.preventDefault();
  }

  function applyChange(list, change) {
    const isAnswerUsable = change.settledAt && change.settle && change.week === week;
    return isAnswerUsable ? change.settle(list, change.saved) : change.apply(list);
  }

  function publish() {
    tasks = week === null || changes.length === 0
      ? loaded
      : changes.reduce(applyChange, loaded).filter((task) => isInWeek(task, week));
    listeners.forEach((listener) => listener());
  }

  const nextChange = () => changes.find((change) => !change.settledAt);

  function settle(change, saved) {
    change.settledAt = ++clock;
    change.saved = saved;
    // Следующие запросы этой задачи исходят из её сохранённого состояния.
    for (const waiting of changes) {
      if (saved && !waiting.settledAt && waiting.taskId !== null && waiting.taskId === change.taskId) {
        waiting.task = mergeSavedWeekTask(waiting.task, saved);
      }
    }
    publish();
    change.resolve(saved);
  }

  // Ждущие изменения той же задачи опирались на неудавшееся — снимаем и их.
  function drop(failed, error) {
    const dropped = changes.filter((change) =>
      change !== failed && !change.settledAt && change.taskId !== null && change.taskId === failed.taskId);
    changes = changes.filter((change) => change !== failed && !dropped.includes(change));
    publish();
    // Настоящая причина — у первого, поэтому его сообщение последнее.
    [...dropped, failed].forEach((change) => change.reject(error));
  }

  async function sendAll() {
    if (isSending) return;
    isSending = true;
    window.addEventListener("beforeunload", warnBeforeClosing);
    let change;
    while ((change = nextChange())) {
      try {
        settle(change, await withTimeout(change.send(change.task), change.timeoutText));
      } catch (error) {
        drop(change, error);
      }
    }
    isSending = false;
    window.removeEventListener("beforeunload", warnBeforeClosing);
    notifySaved();
  }

  return {
    getTasks: () => tasks,
    find: (taskId) => tasks.find((task) => task.id === taskId),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** Показать другую неделю или шаблон (week = null). */
    show(nextWeek, nextTasks = []) {
      week = nextWeek;
      loaded = nextTasks;
      publish();
    },

    /** Отметка перед запросом недели: по ней load поймёт, что в ответе уже есть. */
    startLoad: () => ++clock,

    load(nextTasks, startedAt) {
      loaded = nextTasks;
      changes = changes.filter(({ settledAt }) => !settledAt || settledAt > startedAt);
      publish();
    },

    /** Локальная правка шаблона, без запросов. */
    edit(apply) {
      loaded = apply(loaded);
      publish();
    },

    /** Меняет список сразу и ставит запрос в очередь; ждать можно ответа сервера. */
    push(change) {
      return new Promise((resolve, reject) => {
        changes = [...changes, { taskId: null, ...change, settledAt: 0, resolve, reject }];
        publish();
        sendAll();
      });
    },
  };
}
