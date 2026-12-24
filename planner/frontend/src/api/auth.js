import { apiRequest } from "./client";

export function registerUser(body) {
  return apiRequest("/auth/register", "Failed to register", { method: "POST", body, token: null });
}

export function loginUser(body) {
  return apiRequest("/auth/login", "Failed to login", {
    method: "POST",
    body,
    token: null,
    skipAuthRedirect: true,
  });
}

export function fetchMe(token) {
  return apiRequest("/auth/me", "Failed to fetch user", { token });
}

export function updateProfile(body) {
  return apiRequest("/auth/profile", "Failed to update profile", { method: "PATCH", body });
}

export function updatePassword(body) {
  return apiRequest("/auth/password", "Failed to update password", {
    method: "PATCH",
    body,
    skipAuthRedirect: true,
  });
}

export async function uploadAvatar(file) {
  const formData = new FormData();
  formData.append("file", file);

  return apiRequest("/auth/avatar", "Failed to upload avatar", { method: "POST", body: formData });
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

export function verifyEmail(token) {
  return apiRequest(`/auth/verify-email?token=${encodeURIComponent(token)}`, "Failed to verify email", {
    token: null,
  });
}

export function updateTheme(theme) {
  return apiRequest("/auth/theme", "Failed to update theme", { method: "PATCH", body: { theme } });
}

/** Вид главной: любые из home_titles_hidden, home_cards_clickable, home_tabs_hidden. */
export function updateHomeSettings(settings) {
  return apiRequest("/auth/home-settings", "Failed to update home settings", { method: "PATCH", body: settings });
}

export function updateDayStart(timeHHMM) {
  return apiRequest("/auth/day-start", "Failed to update default day start", {
    method: "PATCH",
    body: { default_day_start_time: timeHHMM },
  });
}

export function updateReminderSettings(settings) {
  return apiRequest("/auth/reminder-settings", "Failed to update reminder settings", {
    method: "PATCH",
    body: settings,
  });
}

export function fetchSessions() {
  return apiRequest("/auth/sessions", "Failed to fetch sessions");
}

export function revokeSession(sessionId) {
  return apiRequest(`/auth/sessions/${sessionId}`, "Failed to revoke session", {
    method: "DELETE",
  });
}

// Best effort for logout: it must finish even offline, so every error is ignored.
export async function revokeCurrentSession() {
  try {
    const options = { skipAuthRedirect: true, signal: AbortSignal.timeout(3000) };
    const sessions = await apiRequest("/auth/sessions", "Failed to fetch sessions", options);
    const current = sessions.find((session) => session.is_current);
    if (current) {
      await apiRequest(`/auth/sessions/${current.id}`, "Failed to revoke session", {
        ...options,
        method: "DELETE",
      });
    }
  } catch {
    // ignore
  }
}

export function revokeOtherSessions() {
  return apiRequest("/auth/sessions", "Failed to revoke sessions", { method: "DELETE" });
}

export function exportAccountData() {
  return apiRequest("/auth/export", "Failed to export account data");
}

export function deleteAccount(password) {
  return apiRequest("/auth/account", "Failed to delete account", {
    method: "DELETE",
    body: { password },
    skipAuthRedirect: true,
  });
}

export function fetchTelegramStatus() {
  return apiRequest("/telegram/status", "Failed to fetch telegram status");
}

export function requestTelegramLinkCode() {
  return apiRequest("/telegram/link-code", "Failed to get telegram link code", { method: "POST" });
}

export function unlinkTelegram() {
  return apiRequest("/telegram/link", "Failed to unlink telegram", { method: "DELETE" });
}
