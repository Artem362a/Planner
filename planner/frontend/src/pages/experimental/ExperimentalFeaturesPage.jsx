import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  fetchMcpAllowlist,
  fetchMcpAudit,
  fetchMcpConnections,
  fetchMcpStatus,
  revokeMcpConnection,
  setMcpAllowlistAccess,
} from "../../api/experimental";

import { formatUtcDateTime as formatDate } from "../../utils/dates";
import { MCP_TOOL_LABELS, groupAuditEntries } from "../../utils/mcpAudit";
import { setDailySuccessesEnabled } from "../../api/dailySuccesses";
import { ChevronIcon } from "../../components/icons";

const SCOPE_NAMES = {
  "planner:read": "Чтение планировщика и статистики",
  "tasks:create": "Создание задач",
  "tasks:edit": "Редактирование и перенос задач",
  "tasks:delete": "Удаление задач",
  "goals:create": "Создание целей",
  "goals:edit": "Редактирование целей",
  "goals:delete": "Удаление целей",
  "organizer:edit": "Заметки, успехи, категории, шаблоны и напоминания",
  "organizer:delete": "Удаление элементов органайзера",
  "schedule:read": "Чтение расписания занятий",
  "feedback:read_all": "Чтение отзывов пользователей",
};

export default function ExperimentalFeaturesPage({ user, onUserUpdate }) {
  const [successesSaving, setSuccessesSaving] = useState(false);
  const [successesError, setSuccessesError] = useState("");
  async function toggleDailySuccesses(event) {
    setSuccessesSaving(true); setSuccessesError("");
    try { onUserUpdate(await setDailySuccessesEnabled(event.target.checked)); }
    catch (err) { setSuccessesError(err.message); }
    finally { setSuccessesSaving(false); }
  }
  const [status, setStatus] = useState(null);
  const [connections, setConnections] = useState([]);
  const [audit, setAudit] = useState([]);
  const [auditFilter, setAuditFilter] = useState("all");
  const [refreshingAudit, setRefreshingAudit] = useState(false);
  const auditGroups = useMemo(() => groupAuditEntries(audit).filter(group => auditFilter === "all" || (auditFilter === "success" ? group.success : !group.success)), [audit, auditFilter]);
  async function refreshAudit() {
    setRefreshingAudit(true); setError("");
    try { const data = await fetchMcpAudit(50); setAudit(Array.isArray(data) ? data : []); }
    catch (err) { setError(err.message || "Не удалось загрузить действия ИИ"); }
    finally { setRefreshingAudit(false); }
  }
  const [allowlist, setAllowlist] = useState([]);
  const [query, setQuery] = useState("");
  const [allowlistOpen, setAllowlistOpen] = useState(false);
  const [allowlistLoading, setAllowlistLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatingId, setUpdatingId] = useState(null);
  const [copied, setCopied] = useState(false);
  const allowlistRef = useRef(null);
  const allowlistInputRef = useRef(null);

  async function loadPersonalData() {
    const [statusData, connectionData, auditData] = await Promise.all([
      fetchMcpStatus(),
      fetchMcpConnections(),
      fetchMcpAudit(50),
    ]);
    setStatus(statusData);
    setConnections(Array.isArray(connectionData) ? connectionData : []);
    setAudit(Array.isArray(auditData) ? auditData : []);
  }

  async function loadAllowlist(value = query) {
    if (user?.role !== "developer") return;
    setAllowlistLoading(true);
    try {
      const data = await fetchMcpAllowlist(value);
      setAllowlist(Array.isArray(data) ? data : []);
    } finally {
      setAllowlistLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError("");
        await loadPersonalData();
      } catch (err) {
        if (!cancelled) {
          setError(err.message || "Не удалось загрузить экспериментальные функции");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (user?.role !== "developer") return undefined;
    let cancelled = false;
    setAllowlistLoading(true);
    const timeout = window.setTimeout(() => {
      fetchMcpAllowlist(query)
        .then((data) => {
          if (!cancelled) setAllowlist(Array.isArray(data) ? data : []);
        })
        .catch((err) => {
          if (!cancelled) setError(err.message || "Не удалось выполнить поиск");
        })
        .finally(() => {
          if (!cancelled) setAllowlistLoading(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [query, user?.role]);

  useEffect(() => {
    function closeAllowlist(event) {
      if (allowlistRef.current && !allowlistRef.current.contains(event.target)) {
        setAllowlistOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeAllowlist);
    return () => document.removeEventListener("pointerdown", closeAllowlist);
  }, []);

  async function handleToggle(item) {
    try {
      setUpdatingId(item.id);
      setError("");
      await setMcpAllowlistAccess(item.id, !item.mcp_enabled);
      await Promise.all([loadAllowlist(query), loadPersonalData()]);
    } catch (err) {
      setError(err.message || "Не удалось изменить доступ пользователя");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleRevoke(connection) {
    if (!window.confirm(`Отозвать доступ у «${connection.client_name}»?`)) return;
    try {
      setUpdatingId(`connection-${connection.id}`);
      await revokeMcpConnection(connection.id);
      await loadPersonalData();
    } catch (err) {
      setError(err.message || "Не удалось отозвать подключение");
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleCopy() {
    if (!status?.resource_url) return;
    await navigator.clipboard.writeText(status.resource_url);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  function toggleAllowlist() {
    setAllowlistOpen((current) => {
      if (!current) window.setTimeout(() => allowlistInputRef.current?.focus(), 0);
      return !current;
    });
  }

  return (
    <div className="app-wrapper experimental-page">
      <div className="app experimental-app">
        <header className="app-header">
          <div className="app-header-left">
            <Link to="/" className="back-link" aria-label="На главную"><ChevronIcon direction="left" size={18} /></Link>
          </div>
          <div className="app-header-center">ЭКСПЕРИМЕНТАЛЬНЫЕ ФУНКЦИИ</div>
          <div className="app-header-right" />
        </header>

        <main className="day-page-main experimental-main">
          <div className="experimental-shell">
            <p className="experimental-lead">Новые возможности планировщика, которые ещё обкатываются.</p>

            <section className="experimental-card daily-successes-setting">
              <div className="experimental-card-title-row">
                <div>
                  <h2>Успехи за день</h2>
                  <p>Записывай, что получилось, в плане дня и смотри результаты по категориям в статистике. При выключении записи сохраняются.</p>
                </div>
                <label className="exp-switch">
                  <input type="checkbox" aria-label="Успехи за день" checked={Boolean(user?.daily_successes_enabled)} disabled={successesSaving} onChange={toggleDailySuccesses} />
                  <span className="exp-switch-track" aria-hidden="true"><span className="exp-switch-thumb" /></span>
                  <span className="exp-switch-label">{user?.daily_successes_enabled ? "Включено" : "Выключено"}</span>
                </label>
              </div>
              {successesError && <p role="alert" className="successes-error">{successesError}</p>}
            </section>

            {loading && <div className="experimental-card">Загрузка…</div>}
            {error && <div className="auth-error experimental-error">{error}</div>}

            {!loading && status && (
              <section className="experimental-card">
                <div className="experimental-card-title-row">
                  <div>
                    <h2>MCP для вашего аккаунта</h2>
                    <p>Подключи ИИ-ассистента к своему плану. Токен живёт {status.access_token_minutes} мин и обновляется сам.</p>
                  </div>
                  <span className={`experimental-status ${status.enabled ? "is-on" : "is-off"}`}>
                    {status.enabled ? "Доступ разрешён" : "Доступ не разрешён"}
                  </span>
                </div>

                <div className="experimental-url-row">
                  <code>{status.resource_url}</code>
                  <button type="button" className="secondary-btn" onClick={handleCopy}>
                    {copied ? "Скопировано" : "Копировать"}
                  </button>
                </div>
                <details className="experimental-setup"><summary>Как подключить</summary><ol>
                  <li>Скопируй адрес выше и добавь его как MCP-сервер в клиенте, поддерживающем OAuth.</li>
                  <li>В открывшемся окне войди в Day Plan и выбери разрешения для этого подключения.</li>
                  <li>Подтверди подключение. Оно появится ниже; здесь можно посмотреть действия ИИ или отозвать доступ.</li>
                </ol></details>
              </section>
            )}

            {!loading && (
              <section className="experimental-card">
                <h2>Подключённые ИИ-клиенты</h2>
                {connections.length === 0 ? (
                  <p className="experimental-empty">Активных и отозванных подключений пока нет.</p>
                ) : (
                  <div className="experimental-connections">
                    {connections.map((connection) => (
                      <article key={connection.id} className="experimental-connection">
                        <div>
                          <strong>{connection.client_name}</strong>
                          <div className="experimental-meta">
                            Подключено {formatDate(connection.created_at)}
                            {connection.last_used_at ? ` · последний вызов ${formatDate(connection.last_used_at)}` : " · вызовов ещё не было"}
                          </div>
                          <details className="exp-scopes">
                            <summary>
                              Разрешения: {connection.scopes.length}
                              <ChevronIcon direction="down" size={12} className="exp-scopes-chevron" />
                            </summary>
                            <div className="experimental-scope-list">
                              {connection.scopes.map((scope) => (
                                <span key={scope}>{SCOPE_NAMES[scope] || scope}</span>
                              ))}
                            </div>
                          </details>
                        </div>
                        {connection.revoked_at ? (
                          <span className="experimental-status is-off">Отозвано</span>
                        ) : (
                          <button
                            type="button"
                            className="danger-btn"
                            disabled={updatingId === `connection-${connection.id}`}
                            onClick={() => handleRevoke(connection)}
                          >
                            Отозвать
                          </button>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}

            {!loading && user?.role === "developer" && (
              <section className="experimental-card">
                <div className="experimental-card-title-row">
                  <div>
                    <h2>Доступ пользователей к ИИ</h2>
                    <p>Отключение пользователя немедленно отзывает все его MCP-токены.</p>
                  </div>
                </div>

                <div className="experimental-combobox" ref={allowlistRef}>
                  <div className={`experimental-combobox-control ${allowlistOpen ? "is-open" : ""}`}>
                    <input
                      ref={allowlistInputRef}
                      role="combobox"
                      aria-expanded={allowlistOpen}
                      aria-controls="experimental-allowlist-options"
                      aria-autocomplete="list"
                      autoComplete="off"
                      value={query}
                      onFocus={() => setAllowlistOpen(true)}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setAllowlistOpen(true);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setAllowlistOpen(false);
                      }}
                      placeholder="Найти по email или имени"
                    />
                    <button
                      type="button"
                      className="experimental-combobox-toggle"
                      aria-label={allowlistOpen ? "Закрыть список" : "Открыть список"}
                      onClick={toggleAllowlist}
                    >
                      <span aria-hidden="true" />
                    </button>
                  </div>

                  {allowlistOpen && (
                    <div id="experimental-allowlist-options" className="experimental-combobox-dropdown">
                      {allowlistLoading ? (
                        <div className="experimental-combobox-message">Ищем пользователей…</div>
                      ) : allowlist.length === 0 ? (
                        <div className="experimental-combobox-message">Никого не нашли</div>
                      ) : (
                        allowlist.map((item) => (
                          <div key={item.id} className="experimental-user-row">
                            <div>
                              <strong>{item.username}</strong>
                              <div className="experimental-meta">
                                {item.email} · {item.role} · подключений: {item.active_connections}
                              </div>
                            </div>
                            <button
                              type="button"
                              className={`experimental-access-btn ${item.mcp_enabled ? "is-remove" : "is-add"}`}
                              disabled={updatingId === item.id}
                              onClick={() => handleToggle(item)}
                            >
                              {item.mcp_enabled ? "Убрать" : "Разрешить"}
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            {!loading && (
              <section className="experimental-card">
                <div className="ui-modal-heading">
                  <div>
                    <h2>Последние действия ИИ</h2>
                    <p className="experimental-meta">50 последних вызовов, повторы в пределах двух минут объединены.</p>
                  </div>
                  <button type="button" className="secondary-btn" disabled={refreshingAudit} onClick={refreshAudit}>{refreshingAudit ? "Загружаем…" : "Обновить"}</button>
                </div>
                <div className="ui-segmented exp-audit-filter" role="group" aria-label="Результат">
                  {[["all", "Все"], ["success", "Выполненные"], ["error", "С ошибкой"]].map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={auditFilter === value} onClick={() => setAuditFilter(value)}>{label}</button>
                  ))}
                </div>
                {auditGroups.length === 0 ? (
                  <p className="experimental-empty">Действий с таким результатом пока нет.</p>
                ) : (
                  <div className="experimental-audit-list">
                    {auditGroups.map(group => (
                      <details key={group.id} className="experimental-audit-group"><summary className="experimental-audit-row">
                        <span className={`experimental-audit-dot ${group.success ? "is-ok" : "is-error"}`} />
                        <div><strong>{MCP_TOOL_LABELS[group.tool_name] || group.tool_name}{group.entries.length > 1 ? ` ×${group.entries.length}` : ""}</strong><div className="experimental-meta">{formatDate(group.entries[0].created_at)}</div></div>
                        <span>{group.success ? "Выполнено" : "Ошибка"}</span>
                      </summary><ul>{group.entries.map(entry => <li key={entry.id}><code>{entry.tool_name}</code> · {formatDate(entry.created_at)}</li>)}</ul></details>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
