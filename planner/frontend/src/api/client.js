function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export async function handleResponse(res, errorText, options = {}) {
  // On most endpoints a 401 means the token expired — clear it and bounce to login.
  // Auth endpoints (login, password change, account deletion) return 401 for a wrong
  // password instead, so they pass skipAuthRedirect to surface the error normally.
  if (res.status === 401 && !options.skipAuthRedirect) {
    localStorage.removeItem("access_token");
    window.location.href = "/login";
    throw httpError("Unauthorized", res.status);
  }
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    // FastAPI validation errors (422) carry a list of objects in detail.
    const detail = typeof error.detail === "string" ? error.detail : "";
    throw httpError(detail || errorText, res.status);
  }
  return res.json();
}
