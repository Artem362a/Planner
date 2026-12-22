import React from "react";
import { Link } from "react-router-dom";
import { fetchGoals } from "../api/goals";
import { fetchOverdueTasks } from "../api/tasks";
import {
  fetchMyNotifications,
  markAllNotificationsRead,
  deleteNotification,
} from "../api/notifications";
import {
  fetchReminders,
  createReminder,
  deleteReminder,
  snoozeReminder,
} from "../api/reminders";

function parseLocalDate(dateStr) {
  const [year, month, day] = String(dateStr || "")
    .split("-")
    .map(Number);

  return new Date(year, (month || 1) - 1, day || 1);
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function diffInDays(fromDate, toDate) {
  const ms = startOfDay(toDate).getTime() - startOfDay(fromDate).getTime();
  return Math.round(ms / 86400000);
}

function buildGoalNotifications(goals) {
  const today = new Date();
  const notifications = [];

  for (const goal of goals) {
    if (!goal || goal.status === "done") continue;

    if (goal.goal_type === "one_time" && goal.target_date) {
      const targetDate = parseLocalDate(goal.target_date);
      const daysLeft = diffInDays(today, targetDate);

      if (daysLeft < 0) {
        notifications.push({
          id: `goal-overdue-${goal.id}`,
          type: "danger",
          source: "goal",
          title: "Цель просрочена",
          text: `Срок цели «${goal.title}» уже прошёл`,
          link: "/goals",
          created_at: goal.target_date,
          is_read: false,
          is_virtual: true,
        });
      } else if (daysLeft === 0) {
        notifications.push({
          id: `goal-today-${goal.id}`,
          type: "warning",
          source: "goal",
          title: "Срок цели сегодня",
          text: `Сегодня дедлайн у цели «${goal.title}»`,
          link: "/goals",
          created_at: goal.target_date,
          is_read: false,
          is_virtual: true,
        });
      } else if (daysLeft === 1) {
        notifications.push({
          id: `goal-tomorrow-${goal.id}`,
          type: "info",
          source: "goal",
          title: "Срок цели завтра",
          text: `Завтра дедлайн у цели «${goal.title}»`,
          link: "/goals",
          created_at: goal.target_date,
          is_read: false,
          is_virtual: true,
        });
      }
    }

    if (goal.goal_type === "recurring") {
      let repeatText = "регулярную цель";
      if (goal.repeat_unit === "day") repeatText = "ежедневную цель";
      if (goal.repeat_unit === "week") repeatText = "еженедельную цель";
      if (goal.repeat_unit === "month") repeatText = "ежемесячную цель";

      notifications.push({
        id: `goal-recurring-${goal.id}`,
        type: "info",
        source: "goal",
        title: "Напоминание по цели",
        text: `Не забудь проверить ${repeatText} «${goal.title}»`,
        link: "/goals",
        created_at: new Date().toISOString(),
        is_read: false,
        is_virtual: true,
      });
    }
  }

  return notifications;
}

function normalizeServerNotification(item) {
  return {
    id: item.id,
    type: item.type || "info",
    source: "system",
    title: item.title || "Уведомление",
    text: item.message || "",
    link: item.link || "/",
    created_at: item.created_at,
    is_read: !!item.is_read,
    is_virtual: false,
  };
}

function buildOverdueNotification(tasks) {
  if (!tasks || tasks.length === 0) return null;
  const count = tasks.length;

  function pluralize(n) {
    if (n >= 11 && n <= 19) return "задач";
    const r = n % 10;
    if (r === 1) return "задача";
    if (r >= 2 && r <= 4) return "задачи";
    return "задач";
  }

  return {
    id: `overdue-tasks-${todayString()}`,
    type: "danger",
    source: "system",
    title: "Просроченные задачи",
    text: `У вас ${count} просроченных ${pluralize(count)}. Откройте план на день, чтобы перенести или игнорировать их.`,
    link: "/day-plan",
    created_at: new Date().toISOString(),
    is_read: false,
    is_virtual: true,
  };
}

function sortNotifications(items) {
  return [...items].sort((a, b) => {
    const aTime = new Date(a.created_at || 0).getTime();
    const bTime = new Date(b.created_at || 0).getTime();
    return bTime - aTime;
  });
}

const VIRTUAL_READ_STORAGE_KEY = "notifications-virtual-read-ids";
const VIRTUAL_DELETED_STORAGE_KEY = "notifications-virtual-deleted-ids";

function loadVirtualReadIds() {
  try {
    const raw = window.localStorage.getItem(VIRTUAL_READ_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveVirtualReadIds(ids) {
  try {
    window.localStorage.setItem(
      VIRTUAL_READ_STORAGE_KEY,
      JSON.stringify(Array.from(ids))
    );
  } catch { /* localStorage недоступен — не критично */ }
}

function loadVirtualDeletedIds() {
  try {
    const raw = window.localStorage.getItem(VIRTUAL_DELETED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveVirtualDeletedIds(ids) {
  try {
    window.localStorage.setItem(
      VIRTUAL_DELETED_STORAGE_KEY,
      JSON.stringify(Array.from(ids))
    );
  } catch { /* localStorage недоступен — не критично */ }
}

const RU_WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

function AlarmClockIcon({ size = 15 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 1.5" />
      <path d="M5.2 3.2 2.5 5.5" />
      <path d="m18.8 3.2 2.7 2.3" />
    </svg>
  );
}

function formatRemindAt(value) {
  // value: "YYYY-MM-DDTHH:MM"
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const hh = String(dt.getHours()).padStart(2, "0");
  const min = String(dt.getMinutes()).padStart(2, "0");
  return `${RU_WEEKDAYS[dt.getDay()]} ${dd}.${mm} · ${hh}:${min}`;
}

function todayString() {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${mm}-${dd}`;
}

function formatRecurrence(reminder) {
  const every = reminder.recur_every;
  const unit = reminder.recur_unit;
  if (!every || !unit) return null;
  if (every === 1) {
    if (unit === "day") return "каждый день";
    if (unit === "week") return "каждую неделю";
    if (unit === "month") return "каждый месяц";
  }
  const unitLabel = { day: "дн.", week: "нед.", month: "мес." }[unit] || unit;
  return `каждые ${every} ${unitLabel}`;
}

export default function NotificationsBell() {
  const [open, setOpen] = React.useState(false);
  const [items, setItems] = React.useState([]);
  const [loading, setLoading] = React.useState(false);
  const [view, setView] = React.useState("notifications"); // notifications | reminders
  const [reminders, setReminders] = React.useState([]);
  const [remindersLoading, setRemindersLoading] = React.useState(false);
  const [reminderText, setReminderText] = React.useState("");
  const [reminderDate, setReminderDate] = React.useState(todayString);
  const [reminderTime, setReminderTime] = React.useState("");
  const [reminderRecurUnit, setReminderRecurUnit] = React.useState("");
  const [reminderRecurEvery, setReminderRecurEvery] = React.useState(1);
  const [reminderError, setReminderError] = React.useState("");
  const [reminderSaving, setReminderSaving] = React.useState(false);
  const wrapRef = React.useRef(null);
  // A repeated click would send a second DELETE and report its 404 as an error.
  const deletingRef = React.useRef(new Set());

  async function loadReminders() {
    try {
      setRemindersLoading(true);
      const data = await fetchReminders();
      setReminders(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error(error);
      setReminders([]);
    } finally {
      setRemindersLoading(false);
    }
  }

  async function handleCreateReminder(e) {
    e.preventDefault();
    const text = reminderText.trim();
    if (!text || !reminderDate || !reminderTime) return;

    const remindAt = `${reminderDate}T${reminderTime}`;
    if (new Date(remindAt).getTime() <= Date.now()) {
      setReminderError("Это время уже прошло");
      return;
    }

    const body = { text, remind_at: remindAt };
    if (reminderRecurUnit) {
      const every = Math.max(1, Number(reminderRecurEvery) || 1);
      body.recur_every = every;
      body.recur_unit = reminderRecurUnit;
    }

    try {
      setReminderSaving(true);
      setReminderError("");
      const created = await createReminder(body);
      setReminders((prev) =>
        [...prev, created].sort((a, b) =>
          a.remind_at < b.remind_at ? -1 : 1
        )
      );
      setReminderText("");
      setReminderTime("");
      setReminderRecurUnit("");
      setReminderRecurEvery(1);
    } catch (error) {
      console.error(error);
      setReminderError("Не удалось создать напоминание");
    } finally {
      setReminderSaving(false);
    }
  }

  async function handleDeleteReminder(id) {
    if (deletingRef.current.has(id)) return;
    deletingRef.current.add(id);
    setReminderError("");
    try {
      await deleteReminder(id).catch((error) => {
        // Уже удалено в другой вкладке или через бота.
        if (error.status !== 404) throw error;
      });
      setReminders((prev) => prev.filter((r) => r.id !== id));
    } catch (error) {
      console.error(error);
      setReminderError("Не удалось удалить напоминание");
    } finally {
      deletingRef.current.delete(id);
    }
  }

  async function handleSnoozeReminder(id, minutes) {
    try {
      const updated = await snoozeReminder(id, minutes);
      setReminders((prev) =>
        prev
          .map((r) => (r.id === id ? updated : r))
          .sort((a, b) => (a.remind_at < b.remind_at ? -1 : 1))
      );
    } catch (error) {
      console.error(error);
    }
  }

  async function loadNotifications() {
    try {
      setLoading(true);

      const [goalsData, serverNotificationsData, overdueData] = await Promise.all([
        fetchGoals().catch(() => []),
        fetchMyNotifications().catch(() => []),
        fetchOverdueTasks().catch(() => []),
      ]);

      const goals = Array.isArray(goalsData) ? goalsData : [];
      const serverNotifications = Array.isArray(serverNotificationsData)
        ? serverNotificationsData
        : [];
      const overdueTasks = Array.isArray(overdueData) ? overdueData : [];

      const virtualReadIds = loadVirtualReadIds();
      const virtualDeletedIds = loadVirtualDeletedIds();

      const goalItems = buildGoalNotifications(goals)
        .filter((item) => !virtualDeletedIds.has(item.id))
        .map((item) =>
          virtualReadIds.has(item.id) ? { ...item, is_read: true } : item
        );

      const overdueNotif = buildOverdueNotification(overdueTasks);
      const overdueItems =
        overdueNotif && !virtualDeletedIds.has(overdueNotif.id)
          ? [virtualReadIds.has(overdueNotif.id) ? { ...overdueNotif, is_read: true } : overdueNotif]
          : [];

      // Skip server-side overdue reminders — replaced by the virtual one above
      const backendItems = serverNotifications
        .filter((item) => item.title !== "Просроченные задачи")
        .map(normalizeServerNotification);

      const allItems = [...backendItems, ...goalItems, ...overdueItems];

      setItems(sortNotifications(allItems).slice(0, 20));
    } catch (error) {
      console.error(error);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  React.useEffect(() => {
    loadNotifications();
    // Поллинг: напоминания (и прочие серверные уведомления) появляются в
    // колокольчике без перезагрузки страницы.
    const timer = setInterval(loadNotifications, 60000);
    return () => clearInterval(timer);
  }, []);

  React.useEffect(() => {
    if (!open) return;

    const hasUnreadServer = items.some(
      (item) => !item.is_virtual && !item.is_read
    );
    const hasUnreadVirtual = items.some(
      (item) => item.is_virtual && !item.is_read
    );

    if (hasUnreadServer) {
      markAllNotificationsRead().catch(() => {});
    }

    if (hasUnreadVirtual) {
      const stored = loadVirtualReadIds();
      items.forEach((item) => {
        if (item.is_virtual && !item.is_read) stored.add(item.id);
      });
      saveVirtualReadIds(stored);
    }

    if (hasUnreadServer || hasUnreadVirtual) {
      setItems((prev) => prev.map((item) => ({ ...item, is_read: true })));
    }
  }, [open, items]);

  React.useEffect(() => {
    function handleClickOutside(event) {
      if (!wrapRef.current) return;
      if (!wrapRef.current.contains(event.target)) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  function handleNotificationClick() {
    setOpen(false);
  }

  async function handleDelete(item, e) {
    e.preventDefault();
    e.stopPropagation();
    if (item.is_virtual) {
      const deleted = loadVirtualDeletedIds();
      deleted.add(item.id);
      saveVirtualDeletedIds(deleted);
    } else {
      try {
        await deleteNotification(item.id).catch((error) => {
          // Уже удалено в другой вкладке.
          if (error.status !== 404) throw error;
        });
      } catch (error) {
        console.error(error);
        return;
      }
    }
    setItems((prev) => prev.filter((n) => n.id !== item.id));
  }

  const unreadCount = items.filter((item) => !item.is_read).length;

  return (
    <div className="header-bell-wrap" ref={wrapRef}>
      <button
        type="button"
        className="header-bell-btn"
        aria-label="Уведомления"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <img
          src="/bell.svg"
          alt=""
          className="header-bell-icon-img"
          aria-hidden="true"
        />

        {unreadCount > 0 && (
          <span className="header-bell-badge">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="notifications-dropdown">
          <div className="notifications-dropdown-head">
            <div className="notifications-title">
              {view === "reminders" ? "Напоминания" : "Уведомления"}
            </div>

            <div className="notifications-head-actions">
              <button
                type="button"
                className={
                  "notifications-refresh-btn" +
                  (view === "reminders" ? " notifications-view-btn--active" : "")
                }
                title={
                  view === "reminders" ? "К уведомлениям" : "Напоминания"
                }
                onClick={() => {
                  const next =
                    view === "reminders" ? "notifications" : "reminders";
                  setView(next);
                  setReminderError("");
                  if (next === "reminders") loadReminders();
                }}
              >
                <AlarmClockIcon />
              </button>

              <button
                type="button"
                className="notifications-refresh-btn"
                aria-label="Обновить"
                onClick={view === "reminders" ? loadReminders : loadNotifications}
                disabled={view === "reminders" ? remindersLoading : loading}
              >
                {(view === "reminders" ? remindersLoading : loading)
                  ? "..."
                  : "↻"}
              </button>
            </div>
          </div>

          {view === "reminders" ? (
            <div className="reminders-view">
              <form className="reminder-form" onSubmit={handleCreateReminder}>
                <input
                  type="text"
                  className="reminder-form-text"
                  placeholder="О чём напомнить?"
                  maxLength={200}
                  value={reminderText}
                  onChange={(e) => setReminderText(e.target.value)}
                />
                <div className="reminder-form-row">
                  <input
                    type="date"
                    aria-label="Дата напоминания"
                    min={todayString()}
                    value={reminderDate}
                    onChange={(e) => setReminderDate(e.target.value)}
                  />
                  <input
                    type="time"
                    aria-label="Время напоминания"
                    value={reminderTime}
                    onChange={(e) => setReminderTime(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="reminder-form-add"
                    disabled={
                      reminderSaving ||
                      !reminderText.trim() ||
                      !reminderDate ||
                      !reminderTime
                    }
                  >
                    Добавить
                  </button>
                </div>
                <div className="reminder-form-row reminder-form-recur">
                  <select
                    value={reminderRecurUnit}
                    onChange={(e) => setReminderRecurUnit(e.target.value)}
                    title="Повторять напоминание"
                  >
                    <option value="">Не повторять</option>
                    <option value="day">Повторять: дни</option>
                    <option value="week">Повторять: недели</option>
                    <option value="month">Повторять: месяцы</option>
                  </select>
                  {reminderRecurUnit && (
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={reminderRecurEvery}
                      onChange={(e) => setReminderRecurEvery(e.target.value)}
                      title="Каждые N"
                    />
                  )}
                </div>
                {reminderError && (
                  <div className="reminder-form-error">{reminderError}</div>
                )}
              </form>

              {remindersLoading && reminders.length === 0 ? (
                <div className="notifications-empty">Загрузка...</div>
              ) : reminders.length === 0 ? (
                <div className="notifications-empty">
                  Нет запланированных напоминаний
                </div>
              ) : (
                <div className="reminders-list">
                  {reminders.map((r) => (
                    <div key={r.id} className="reminder-item">
                      <div className="reminder-item-body">
                        <div className="reminder-item-when">
                          {formatRemindAt(r.remind_at)}
                          {formatRecurrence(r) && (
                            <span
                              className="reminder-item-recur"
                              title="Повторяющееся напоминание"
                            >
                              {" "}
                              · 🔁 {formatRecurrence(r)}
                            </span>
                          )}
                          {r.kind === "task" && (
                            <span title="Создано из задачи в плане дня"> · 📋</span>
                          )}
                        </div>
                        <div className="reminder-item-text">{r.text}</div>
                        <div className="reminder-item-snooze">
                          {[
                            [15, "+15м"],
                            [60, "+1ч"],
                            [24 * 60, "+1д"],
                          ].map(([minutes, label]) => (
                            <button
                              key={minutes}
                              type="button"
                              className="reminder-snooze-btn"
                              title={`Отложить на ${label.slice(1)}`}
                              onClick={() => handleSnoozeReminder(r.id, minutes)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="notification-delete-btn"
                        onClick={() => handleDeleteReminder(r.id)}
                        aria-label="Удалить напоминание"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : loading && items.length === 0 ? (
            <div className="notifications-empty">Загрузка...</div>
          ) : items.length === 0 ? (
            <div className="notifications-empty">
              Пока нет новых уведомлений
            </div>
          ) : (
            <div className="notifications-list">
              {items.map((item) => (
                <Link
                  key={item.id}
                  to={item.link || "/"}
                  className={`notification-item notification-item--${item.type} ${item.is_read ? "notification-item--read" : ""}`}
                  onClick={() => handleNotificationClick(item)}
                >
                  <div className="notification-item-top">
                    <div className="notification-item-title">{item.title}</div>

                    <div className="notification-item-top-right">
                      {item.source && (
                        <span className="notification-item-source">
                          {item.source === "goal"
                            ? "Цель"
                            : item.source === "system"
                            ? "Система"
                            : item.source}
                        </span>
                      )}
                      <button
                        type="button"
                        className="notification-delete-btn"
                        onClick={(e) => handleDelete(item, e)}
                        aria-label="Удалить уведомление"
                      >
                        ×
                      </button>
                    </div>
                  </div>

                  <div className="notification-item-text">{item.text}</div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}