import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as auth from "./auth";
import * as dailySuccesses from "./dailySuccesses";
import * as experimental from "./experimental";
import * as feedback from "./feedback";
import * as goals from "./goals";
import * as inbox from "./inbox";
import * as notifications from "./notifications";
import * as reminders from "./reminders";
import * as schedule from "./schedule";
import * as statistics from "./statistics";
import * as tasks from "./tasks";

const DAY = "2026-10-05";
const file = new File(["x"], "a.png", { type: "image/png" });
const body = { title: "t", nested: [1] };

const goalIn = { title: " Цель ", description: " ", has_stages: 1 };
const goalOut = {
  title: "Цель", description: null, color: "#7ECF8A", category_key: null, status: "active",
  goal_type: "one_time", target_date: null, repeat_unit: null, has_stages: true, schedule_mode: null,
};
const stageOut = { title: "Этап", done: false, planned_date: null };
const successesError = "Не удалось сохранить или загрузить успехи";

// [вызов, запрос, тело (объект — JSON, массив — поля формы), текст ошибки, особенности]
const REQUESTS = {
  auth: [auth, {
    registerUser: [[body], "POST /auth/register", body, "Failed to register", { token: null }],
    loginUser: [[body], "POST /auth/login", body, "Failed to login", { token: null, keepsSession: true }],
    fetchMe: [["given"], "GET /auth/me", null, "Failed to fetch user", { token: "given" }],
    updateProfile: [[body], "PATCH /auth/profile", body, "Failed to update profile"],
    updatePassword: [[body], "PATCH /auth/password", body, "Failed to update password", { keepsSession: true }],
    uploadAvatar: [[file], "POST /auth/avatar", [["file", file]], "Failed to upload avatar"],
    verifyEmail: [["a b&c"], "GET /auth/verify-email?token=a%20b%26c", null, "Failed to verify email", { token: null }],
    updateTheme: [["dark"], "PATCH /auth/theme", { theme: "dark" }, "Failed to update theme"],
    updateHomeSettings: [[{ home_titles_hidden: true }], "PATCH /auth/home-settings", { home_titles_hidden: true }, "Failed to update home settings"],
    updateDayStart: [["07:00"], "PATCH /auth/day-start", { default_day_start_time: "07:00" }, "Failed to update default day start"],
    updateReminderSettings: [[body], "PATCH /auth/reminder-settings", body, "Failed to update reminder settings"],
    fetchSessions: [[], "GET /auth/sessions", null, "Failed to fetch sessions"],
    revokeSession: [[7], "DELETE /auth/sessions/7", null, "Failed to revoke session"],
    revokeOtherSessions: [[], "DELETE /auth/sessions", null, "Failed to revoke sessions"],
    exportAccountData: [[], "GET /auth/export", null, "Failed to export account data"],
    deleteAccount: [["pw"], "DELETE /auth/account", { password: "pw" }, "Failed to delete account", { keepsSession: true }],
    fetchTelegramStatus: [[], "GET /telegram/status", null, "Failed to fetch telegram status"],
    requestTelegramLinkCode: [[], "POST /telegram/link-code", null, "Failed to get telegram link code"],
    unlinkTelegram: [[], "DELETE /telegram/link", null, "Failed to unlink telegram"],
  }],
  dailySuccesses: [dailySuccesses, {
    setDailySuccessesEnabled: [[true], "PUT /experimental/daily-successes", { enabled: true }, successesError],
    fetchDailySuccesses: [
      [{ startDate: DAY, endDate: DAY, categoryIds: [3, "none", 4], offset: 5 }],
      `GET /daily-successes?offset=5&limit=50&start_date=${DAY}&end_date=${DAY}&category_ids=3&uncategorized=true&category_ids=4`,
      null, successesError,
    ],
    fetchDailySuccessesSummary: [[{ startDate: DAY }], `GET /daily-successes/summary?start_date=${DAY}`, null, successesError],
    saveDailySuccess: [[body, 7], "PUT /daily-successes/7", body, successesError],
    deleteDailySuccess: [[7], "DELETE /daily-successes/7", null, successesError],
  }],
  experimental: [experimental, {
    fetchMcpStatus: [[], "GET /experimental/mcp/status", null, "Не удалось получить статус MCP"],
    fetchMcpAllowlist: [[" a&b "], "GET /experimental/mcp/allowlist?q=a%26b", null, "Не удалось загрузить allowlist"],
    setMcpAllowlistAccess: [[7, false], "PUT /experimental/mcp/allowlist/7", { enabled: false }, "Не удалось изменить доступ к MCP"],
    fetchMcpConnections: [[], "GET /experimental/mcp/connections", null, "Не удалось загрузить подключения ИИ"],
    revokeMcpConnection: [[7], "DELETE /experimental/mcp/connections/7", null, "Не удалось отозвать подключение"],
    fetchMcpAudit: [[], "GET /experimental/mcp/audit?limit=50", null, "Не удалось загрузить историю MCP"],
    fetchOAuthRequest: [["a/b"], "GET /experimental/mcp/oauth-requests/a%2Fb", null, "Запрос подключения истёк или недействителен"],
    approveOAuthRequest: [["a/b", ["s"]], "POST /experimental/mcp/oauth-requests/a%2Fb/approve", { scopes: ["s"] }, "Не удалось разрешить подключение"],
    denyOAuthRequest: [["a/b"], "POST /experimental/mcp/oauth-requests/a%2Fb/deny", null, "Не удалось отклонить подключение"],
  }],
  feedback: [feedback, {
    submitFeedback: [
      [{ category: "c", type: "bug", name: "", contact: "me", message: "m", screenshots: [file, file] }],
      "POST /feedback",
      [["category", "c"], ["type", "bug"], ["contact", "me"], ["message", "m"], ["screenshots", file], ["screenshots", file]],
      "Failed to submit feedback",
    ],
    fetchFeedbackList: [[], "GET /feedback", null, "Failed to fetch feedback"],
    updateFeedbackStatus: [[7, "done"], "PATCH /feedback/7", { status: "done" }, "Failed to update feedback status"],
    fetchMyFeedbackList: [[], "GET /feedback/my", null, "Failed to fetch my feedback"],
    replyToFeedback: [[7, "r"], "PATCH /feedback/7/reply", { reply: "r" }, "Failed to reply to feedback"],
  }],
  goals: [goals, {
    fetchGoals: [[], "GET /goals", null, "Failed to fetch goals"],
    createGoal: [[goalIn], "POST /goals", goalOut, "Failed to create goal"],
    updateGoal: [[7, goalIn], "PATCH /goals/7", goalOut, "Failed to update goal"],
    deleteGoal: [[7], "DELETE /goals/7", null, "Failed to delete goal"],
    toggleGoalFocus: [[7], "PATCH /goals/7/focus", null, "Failed to toggle goal focus"],
    createGoalStage: [[7, { title: " Этап " }], "POST /goals/7/stages", stageOut, "Failed to create goal stage"],
    updateGoalStage: [[7, 8, { title: "Этап", order_index: 0 }], "PATCH /goals/7/stages/8", { ...stageOut, order_index: 0 }, "Failed to update goal stage"],
    deleteGoalStage: [[7, 8], "DELETE /goals/7/stages/8", null, "Failed to delete goal stage"],
    fetchGoalsForDay: [[DAY], `GET /goals/day/${DAY}`, null, "Failed to fetch goals for day"],
    toggleGoalDayItem: [[body], "PATCH /goals/day-item/toggle", body, "Failed to toggle day goal item"],
    toggleGoalWeekItem: [[body], "PATCH /goals/week-item/toggle", body, "Failed to toggle week goal item"],
    fetchGoalsWeekGrid: [[DAY], `GET /goals/week-grid?week_start=${DAY}`, null, "Failed to fetch goals week grid"],
  }],
  inbox: [inbox, {
    fetchInboxTasks: [[], "GET /inbox", null, "Failed to fetch inbox tasks"],
    createInboxTask: [[body], "POST /inbox", body, "Failed to create inbox task"],
    updateInboxTask: [[7, body], "PATCH /inbox/7", body, "Failed to update inbox task"],
    deleteInboxTask: [[7], "DELETE /inbox/7", null, "Failed to delete inbox task"],
    assignInboxToDay: [[7, DAY], "POST /inbox/7/assign-day", { day: DAY }, "Failed to assign inbox task to day"],
    assignInboxToWeek: [[7, DAY], "POST /inbox/7/assign-week", { week_start: DAY }, "Failed to assign inbox task to week"],
  }],
  notifications: [notifications, {
    fetchMyNotifications: [[], "GET /notifications", null, "Failed to fetch notifications"],
    fetchUsersForNotifications: [[], "GET /notifications/users", null, "Failed to fetch users"],
    sendNotification: [[body], "POST /notifications/send", body, "Failed to send notification"],
    markAllNotificationsRead: [[], "PATCH /notifications/read-all", null, "Failed to mark all notifications as read"],
    deleteNotification: [[7], "DELETE /notifications/7", null, "Failed to delete notification"],
  }],
  reminders: [reminders, {
    fetchReminders: [[], "GET /reminders", null, "Failed to fetch reminders"],
    createReminder: [[body], "POST /reminders", body, "Failed to create reminder"],
    deleteReminder: [[7], "DELETE /reminders/7", null, "Failed to delete reminder"],
    snoozeReminder: [[7, 30], "POST /reminders/7/snooze", { minutes: 30 }, "Failed to snooze reminder"],
  }],
  schedule: [schedule, {
    fetchScheduleSubscription: [[], "GET /schedule/subscription", null, "Не удалось загрузить настройки расписания"],
    saveScheduleSubscription: [[body], "POST /schedule/subscription", body, "Не удалось подключить расписание"],
    syncScheduleNow: [[], "POST /schedule/sync", null, "Не удалось обновить расписание"],
    disconnectSchedule: [[], "DELETE /schedule/subscription?remove_future_tasks=false", null, "Не удалось отключить расписание"],
    fetchScheduleWeek: [[DAY], `GET /schedule/week?week_start=${DAY}&lesson_type=all`, null, "Не удалось загрузить расписание на неделю"],
  }],
  statistics: [statistics, {
    fetchStatistics: [
      [7, { startDate: DAY, endDate: DAY }],
      `GET /statistics?period_days=7&start_date=${DAY}&end_date=${DAY}`,
      null, "Ошибка загрузки статистики",
    ],
  }],
  tasks: [tasks, {
    fetchDayTasks: [[DAY], `GET /day/${DAY}`, null, "Failed to fetch day tasks"],
    createDayTask: [[DAY, body], `POST /day/${DAY}/tasks`, body, "Failed to create day task", { changedDay: DAY }],
    updateDayTask: [[DAY, 7, body], `PATCH /day/${DAY}/tasks/7`, body, "Failed to update day task", { changedDay: DAY }],
    logDayTaskVolume: [[DAY, 7, 3], `PUT /day/${DAY}/tasks/7/volume`, { done: 3 }, "Failed to save progress", { changedDay: DAY }],
    deleteDayTask: [[DAY, 7], `DELETE /day/${DAY}/tasks/7`, null, "Failed to delete day task", { changedDay: DAY }],
    reorderDayTasks: [[DAY, [2, 1]], `POST /day/${DAY}/reorder`, { ordered_ids: [2, 1] }, "Failed to reorder day tasks", { changedDay: DAY }],
    carryOverUnfinished: [[DAY], `POST /day/${DAY}/carry-over`, null, "Failed to carry over tasks", { changedDay: DAY }],
    fetchDaySettings: [[DAY], `GET /day/${DAY}/settings`, null, "Failed to fetch day settings"],
    saveDaySettings: [[DAY, "07:00"], `PUT /day/${DAY}/settings`, { start_time: "07:00" }, "Failed to save day settings"],
    fetchDayTemplates: [[], "GET /day-templates", null, "Failed to fetch day templates"],
    createDayTemplate: [[body], "POST /day-templates", body, "Failed to create day template"],
    applyDayTemplate: [[7, DAY], `POST /day-templates/7/apply/${DAY}`, null, "Failed to apply day template"],
    updateDayTemplate: [[7, body], "PATCH /day-templates/7", body, "Failed to update day template"],
    deleteDayTemplate: [[7], "DELETE /day-templates/7", null, "Failed to delete day template"],
    fetchCategories: [[], "GET /categories", null, "Failed to fetch categories"],
    createCategory: [[body], "POST /categories", body, "Failed to create category"],
    updateCategory: [[7, body], "PATCH /categories/7", body, "Failed to update category"],
    deleteCategory: [[7], "DELETE /categories/7", null, "Failed to delete category"],
    fetchWeekTemplates: [[], "GET /week-templates", null, "Failed to fetch week templates"],
    createWeekTemplate: [[body], "POST /week-templates", body, "Failed to create week template"],
    applyWeekTemplate: [[7, DAY], "POST /week-templates/7/apply", { week_start: DAY }, "Failed to apply week template"],
    updateWeekTemplate: [[7, body], "PATCH /week-templates/7", body, "Failed to update week template"],
    deleteWeekTemplate: [[7], "DELETE /week-templates/7", null, "Failed to delete week template"],
    fetchWeekImportCandidates: [[DAY], `GET /week-import-candidates/${DAY}?days_ahead=2&days_back=7`, null, "Failed to fetch week import candidates"],
    importWeekTasksToDay: [[DAY, [body]], "POST /day/import-week-tasks", { target_day: DAY, items: [body] }, "Failed to import week tasks"],
    fetchWeekTasks: [[DAY], `GET /week-tasks?week_start=${DAY}`, null, "Failed to fetch week tasks"],
    fetchImportantWeekTasks: [[DAY, { fallbackToPending: true }], `GET /week-tasks/important?week_start=${DAY}&fallback_to_pending=true`, null, "Failed to fetch important week tasks"],
    createWeekTask: [[body], "POST /week-tasks", body, "Failed to create week task"],
    deleteWeekTask: [[7], "DELETE /week-tasks/7", null, "Failed to delete week task"],
    reorderWeekTasks: [[[2, 1]], "POST /week-tasks/reorder", { ordered_ids: [2, 1] }, "Failed to reorder week tasks"],
    updateWeekTask: [[7, body], "PATCH /week-tasks/7", body, "Failed to update week task"],
    setWeekTaskWeekStatus: [[7, DAY, 1], "PUT /week-tasks/7/week-status", { week_start: DAY, status: 1 }, "Failed to set week task week status"],
    setWeekTaskDates: [[7, body], "PUT /week-tasks/7/dates", body, "Failed to move week task"],
    moveWeekTaskDay: [[7, body], "PUT /week-tasks/7/move-day", body, "Failed to move week task day"],
    setWeekTaskRepeatDays: [[7, body], "PUT /week-tasks/7/repeat-days", body, "Failed to change week task repeat days"],
    setWeekTaskDayStatus: [[7, DAY, 1], "PUT /week-tasks/7/day-status", { day: DAY, status: 1 }, "Failed to set week task day status"],
    setWeekTaskStatus: [[7, 1, DAY], "PUT /week-tasks/7/status", { status: 1, week_start: DAY }, "Failed to set week task status"],
    logWeekTaskVolume: [[7, DAY, 3], "PUT /week-tasks/7/volume", { day: DAY, done: 3 }, "Failed to save progress", { changedDay: DAY }],
    fetchOverdueTasks: [[], "GET /day-tasks/overdue", null, "Failed to fetch overdue tasks"],
    dismissOverdueTask: [[7], "DELETE /day-tasks/7/dismiss", null, "Failed to dismiss task", { changedDay: undefined }],
    rescheduleTask: [[7, DAY], "POST /day-tasks/7/reschedule", { new_date: DAY }, "Failed to reschedule task", { changedDay: undefined }],
    fetchDayNote: [[DAY], `GET /day-notes/${DAY}`, null, "Failed to fetch day note"],
    saveDayNote: [[DAY, ""], `PUT /day-notes/${DAY}`, { text: "" }, "Failed to save day note"],
  }],
};

// Не один запрос к серверу: своя проверка ниже либо работа только с localStorage.
const NOT_IN_TABLE = ["getToken", "removeToken", "revokeCurrentSession", "saveToken"];

const ROWS = Object.values(REQUESTS).flatMap(([module, calls]) =>
  Object.entries(calls).map(([name, [args, request, sent, errorText, special = {}]]) => ({
    name, call: () => module[name](...args), request, sent, errorText, special,
  })));

let originalLocation;
let fetchMock;
let changedDays;

const respond = (status, data) =>
  fetchMock.mockImplementation(async () => ({ status, ok: status < 300, json: async () => data }));
const onChange = (event) => changedDays.push(event.detail.dayString);

function lastRequest() {
  const [url, { method = "GET", headers = {}, body: sent, ...rest } = {}] = fetchMock.mock.calls.at(-1);
  expect(url.startsWith("/api/")).toBe(true);
  return { request: `${method} ${url.slice(4)}`, headers, sent, rest };
}

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  originalLocation = window.location;
  Object.defineProperty(window, "location", { configurable: true, writable: true, value: { href: "/here" } });
  localStorage.setItem("access_token", "stored");
  changedDays = [];
  window.addEventListener("day-tasks-changed", onChange);
});

afterEach(() => {
  window.removeEventListener("day-tasks-changed", onChange);
  Object.defineProperty(window, "location", { configurable: true, writable: true, value: originalLocation });
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("covers every API function", () => {
  const exported = Object.values(REQUESTS).flatMap(([module]) => Object.keys(module));
  expect([...ROWS.map((row) => row.name), ...NOT_IN_TABLE].sort()).toEqual(exported.sort());
});

describe.each(ROWS)("$name", ({ call, request, sent, errorText, special }) => {
  const isForm = Array.isArray(sent);

  it("sends the request", async () => {
    respond(200, { id: 1 });
    expect(await call()).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const actual = lastRequest();
    expect(actual.request).toBe(request);
    expect(actual.rest).toEqual({});
    const token = special.token === undefined ? "stored" : special.token;
    expect(actual.headers).toEqual({
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(sent && !isForm ? { "Content-Type": "application/json" } : {}),
    });
    if (isForm) expect([...actual.sent.entries()]).toEqual(sent);
    else expect(actual.sent).toBe(sent ? JSON.stringify(sent) : undefined);
    expect(changedDays).toEqual("changedDay" in special ? [special.changedDay] : []);
  });

  it("sends no Authorization header without a stored token", async () => {
    localStorage.clear();
    respond(200, {});
    await call();
    expect(lastRequest().headers.Authorization).toBe(special.token ? `Bearer ${special.token}` : undefined);
  });

  it("reports a failure", async () => {
    respond(500, {});
    await expect(call()).rejects.toMatchObject({ message: errorText, status: 500 });
    expect(changedDays).toEqual([]);
  });

  it(special.keepsSession ? "keeps the session on 401" : "ends the session on 401", async () => {
    respond(401, { detail: "Wrong password" });
    await expect(call()).rejects.toThrow(special.keepsSession ? "Wrong password" : "Unauthorized");
    expect(localStorage.getItem("access_token")).toBe(special.keepsSession ? "stored" : null);
    expect(window.location.href).toBe(special.keepsSession ? "/here" : "/login");
  });
});

describe("requests with other arguments", () => {
  it.each([
    [() => dailySuccesses.fetchDailySuccesses(), "GET /daily-successes?offset=0&limit=50"],
    [() => dailySuccesses.fetchDailySuccessesSummary(), "GET /daily-successes/summary?"],
    [() => dailySuccesses.saveDailySuccess(body), "POST /daily-successes"],
    [() => experimental.fetchMcpAllowlist("  "), "GET /experimental/mcp/allowlist"],
    [() => experimental.fetchMcpAudit(5), "GET /experimental/mcp/audit?limit=5"],
    [() => schedule.disconnectSchedule(true), "DELETE /schedule/subscription?remove_future_tasks=true"],
    [() => statistics.fetchStatistics(), "GET /statistics?period_days=30"],
    [
      () => statistics.fetchStatistics(30, { startDate: DAY, endDate: DAY, allTime: true }),
      "GET /statistics?period_days=30&all_time=true",
    ],
    [() => tasks.fetchImportantWeekTasks(DAY), `GET /week-tasks/important?week_start=${DAY}`],
  ])("%s", async (call, request) => {
    respond(200, {});
    await call();
    expect(lastRequest().request).toBe(request);
  });
});

describe("revokeCurrentSession", () => {
  it("deletes the current session with a time limit", async () => {
    respond(200, [{ id: 1 }, { id: 2, is_current: true }]);
    await auth.revokeCurrentSession();
    expect(fetchMock.mock.calls.map(([url, options]) => [url, options.method ?? "GET"])).toEqual([
      ["/api/auth/sessions", "GET"],
      ["/api/auth/sessions/2", "DELETE"],
    ]);
    for (const [, options] of fetchMock.mock.calls) {
      expect(options.headers).toEqual({ Authorization: "Bearer stored" });
      expect(options.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it.each([401, 500])("ignores a %s response without leaving the page", async (status) => {
    respond(status, { detail: "x" });
    await expect(auth.revokeCurrentSession()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("/here");
    expect(localStorage.getItem("access_token")).toBe("stored");
  });

  it("ignores a network failure", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    await expect(auth.revokeCurrentSession()).resolves.toBeUndefined();
  });
});
