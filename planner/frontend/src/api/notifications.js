import { apiRequest } from "./client";

export function fetchMyNotifications() {
  return apiRequest("/notifications", "Failed to fetch notifications");
}

export function fetchUsersForNotifications() {
  return apiRequest("/notifications/users", "Failed to fetch users");
}

export function sendNotification(body) {
  return apiRequest("/notifications/send", "Failed to send notification", { method: "POST", body });
}

export function markAllNotificationsRead() {
  return apiRequest("/notifications/read-all", "Failed to mark all notifications as read", {
    method: "PATCH",
  });
}

export function deleteNotification(notificationId) {
  return apiRequest(`/notifications/${notificationId}`, "Failed to delete notification", {
    method: "DELETE",
  });
}
