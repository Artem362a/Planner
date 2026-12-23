import { apiRequest } from "./client";

export async function submitFeedback({ category, type, name, contact, message, screenshots = [] }) {
  const formData = new FormData();
  formData.append("category", category);
  formData.append("type", type);
  if (name) formData.append("name", name);
  if (contact) formData.append("contact", contact);
  formData.append("message", message);
  for (const file of screenshots) {
    formData.append("screenshots", file);
  }

  return apiRequest("/feedback", "Failed to submit feedback", { method: "POST", body: formData });
}

export function fetchFeedbackList() {
  return apiRequest("/feedback", "Failed to fetch feedback");
}

export function updateFeedbackStatus(feedbackId, status) {
  return apiRequest(`/feedback/${feedbackId}`, "Failed to update feedback status", {
    method: "PATCH",
    body: { status },
  });
}

export function fetchMyFeedbackList() {
  return apiRequest("/feedback/my", "Failed to fetch my feedback");
}

export function replyToFeedback(feedbackId, reply) {
  return apiRequest(`/feedback/${feedbackId}/reply`, "Failed to reply to feedback", {
    method: "PATCH",
    body: { reply },
  });
}
