import { handleResponse } from "./client";

//const API_URL = "http://127.0.0.1:8000";
const API_URL = "/api";

function getAuthHeaders(extraHeaders = {}) {
  const token = getToken();

  return {
    ...extraHeaders,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function registerUser(body) {
  const res = await fetch(`${API_URL}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  return await handleResponse(res, "Failed to register");
}

export async function loginUser(body) {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  return await handleResponse(res, "Failed to login", { skipAuthRedirect: true });
}

export async function fetchMe(token) {
  const res = await fetch(`${API_URL}/auth/me`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  return await handleResponse(res, "Failed to fetch user");
}

export async function updateProfile(body) {
  const res = await fetch(`${API_URL}/auth/profile`, {
    method: "PATCH",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });

  return await handleResponse(res, "Failed to update profile");
}

export async function updatePassword(body) {
  const res = await fetch(`${API_URL}/auth/password`, {
    method: "PATCH",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
  });

  return await handleResponse(res, "Failed to update password", { skipAuthRedirect: true });
}

export async function uploadAvatar(file) {
  const formData = new FormData();
  formData.append("file", file);

  const res = await fetch(`${API_URL}/auth/avatar`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: formData,
  });

  return await handleResponse(res, "Failed to upload avatar");
}

export function saveToken(token) {
  localStorage.setItem("access_token", token);
}

export function getToken() {
  return localStorage.getItem("access_token");
}

export function removeToken() {
  localStorage.removeItem("access_token");
}
export async function verifyEmail(token) {
  const res = await fetch(`${API_URL}/auth/verify-email?token=${encodeURIComponent(token)}`);

  return await handleResponse(res, "Failed to verify email");
}

export async function updateTheme(theme) {
  const res = await fetch(`${API_URL}/auth/theme`, {
    method: "PATCH",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ theme }),
  });

  return await handleResponse(res, "Failed to update theme");
}

export async function updateDayStart(timeHHMM) {
  const res = await fetch(`${API_URL}/auth/day-start`, {
    method: "PATCH",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ default_day_start_time: timeHHMM }),
  });

  return await handleResponse(res, "Failed to update default day start");
}

export async function updateReminderSettings(settings) {
  const res = await fetch(`${API_URL}/auth/reminder-settings`, {
    method: "PATCH",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(settings),
  });

  return await handleResponse(res, "Failed to update reminder settings");
}

export async function fetchSessions() {
  const res = await fetch(`${API_URL}/auth/sessions`, {
    headers: getAuthHeaders(),
  });

  return await handleResponse(res, "Failed to fetch sessions");
}

export async function revokeSession(sessionId) {
  const res = await fetch(`${API_URL}/auth/sessions/${sessionId}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });

  return await handleResponse(res, "Failed to revoke session");
}

// Best effort for logout: it must finish even offline, so every error is ignored.
// Plain fetch because handleResponse would redirect to /login on a 401.
export async function revokeCurrentSession() {
  try {
    const options = {
      headers: getAuthHeaders(),
      signal: AbortSignal.timeout(3000),
    };
    const res = await fetch(`${API_URL}/auth/sessions`, options);
    const current = (await res.json()).find((session) => session.is_current);
    if (current) {
      await fetch(`${API_URL}/auth/sessions/${current.id}`, {
        ...options,
        method: "DELETE",
      });
    }
  } catch {
    // ignore
  }
}

export async function revokeOtherSessions() {
  const res = await fetch(`${API_URL}/auth/sessions`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });

  return await handleResponse(res, "Failed to revoke sessions");
}

export async function exportAccountData() {
  const res = await fetch(`${API_URL}/auth/export`, {
    headers: getAuthHeaders(),
  });

  return await handleResponse(res, "Failed to export account data");
}

export async function deleteAccount(password) {
  const res = await fetch(`${API_URL}/auth/account`, {
    method: "DELETE",
    headers: getAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ password }),
  });

  return await handleResponse(res, "Failed to delete account", { skipAuthRedirect: true });
}

export async function fetchTelegramStatus() {
  const res = await fetch(`${API_URL}/telegram/status`, {
    headers: getAuthHeaders(),
  });

  return await handleResponse(res, "Failed to fetch telegram status");
}

export async function requestTelegramLinkCode() {
  const res = await fetch(`${API_URL}/telegram/link-code`, {
    method: "POST",
    headers: getAuthHeaders(),
  });

  return await handleResponse(res, "Failed to get telegram link code");
}

export async function unlinkTelegram() {
  const res = await fetch(`${API_URL}/telegram/link`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });

  return await handleResponse(res, "Failed to unlink telegram");
}
