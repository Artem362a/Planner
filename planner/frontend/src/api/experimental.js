import { apiRequest } from "./client";

export function fetchMcpStatus() {
  return apiRequest("/experimental/mcp/status", "Не удалось получить статус MCP");
}

export async function fetchMcpAllowlist(query = "") {
  const search = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
  return apiRequest(`/experimental/mcp/allowlist${search}`, "Не удалось загрузить allowlist");
}

export function setMcpAllowlistAccess(userId, enabled) {
  return apiRequest(`/experimental/mcp/allowlist/${userId}`, "Не удалось изменить доступ к MCP", {
    method: "PUT",
    body: { enabled },
  });
}

export function fetchMcpConnections() {
  return apiRequest("/experimental/mcp/connections", "Не удалось загрузить подключения ИИ");
}

export function revokeMcpConnection(grantId) {
  return apiRequest(`/experimental/mcp/connections/${grantId}`, "Не удалось отозвать подключение", {
    method: "DELETE",
  });
}

export function fetchMcpAudit(limit = 50) {
  return apiRequest(`/experimental/mcp/audit?limit=${limit}`, "Не удалось загрузить историю MCP");
}

export function fetchOAuthRequest(requestId) {
  return apiRequest(
    `/experimental/mcp/oauth-requests/${encodeURIComponent(requestId)}`,
    "Запрос подключения истёк или недействителен"
  );
}

export function approveOAuthRequest(requestId, scopes) {
  return apiRequest(
    `/experimental/mcp/oauth-requests/${encodeURIComponent(requestId)}/approve`,
    "Не удалось разрешить подключение",
    { method: "POST", body: { scopes } }
  );
}

export function denyOAuthRequest(requestId) {
  return apiRequest(
    `/experimental/mcp/oauth-requests/${encodeURIComponent(requestId)}/deny`,
    "Не удалось отклонить подключение",
    { method: "POST" }
  );
}
