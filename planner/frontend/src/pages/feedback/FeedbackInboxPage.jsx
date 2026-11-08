import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { fetchFeedbackList, updateFeedbackStatus, replyToFeedback } from "../../api/feedback";
import CategoryPicker from "../../components/forms/CategoryPicker";
import { FEEDBACK_CATEGORIES, FEEDBACK_TYPES, FEEDBACK_STATUSES, filterFeedback } from "../../utils/feedback";
import { formatUtcDateTime, parseUtcDate } from "../../utils/dates";
import { ArrowIcon, ChevronIcon } from "../../components/icons";

const STATUS_TABS = [
  { status: "active", label: "Активные" },
  { status: "resolved", label: "Решённые" },
  { status: "all", label: "Все" },
];

const STATUS_ACTIONS = [
  ["in_progress", "В работу"],
  ["resolved", "Решено"],
  ["new", "Вернуть в новые"],
];

function statusTone(status) {
  if (status === "resolved") return "resolved";
  if (status === "in_progress") return "progress";
  return "new";
}

function plural(count, one, few, many) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export default function FeedbackInboxPage() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filters, setFilters] = useState({ status: "active", category: "Все", type: "Все", query: "", unanswered: false });
  const [sort, setSort] = useState("newest");
  const [limit, setLimit] = useState(20);
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [replyDrafts, setReplyDrafts] = useState({});

  async function loadFeedback() {
    setLoading(true); setError("");
    try {
      const data = await fetchFeedbackList();
      const list = Array.isArray(data) ? data : [];
      setItems(list); setSelected([]);
      setReplyDrafts(prev => Object.fromEntries(list.map(item => [item.id, prev[item.id] ?? item.developer_reply ?? ""])));
    } catch (err) { setError(err.message || "Не удалось загрузить обращения"); }
    finally { setLoading(false); }
  }
  useEffect(() => { loadFeedback(); }, []);

  const categories = useMemo(() => [...new Set([...FEEDBACK_CATEGORIES, ...items.map(item => item.category).filter(Boolean)])], [items]);
  const types = useMemo(() => [...new Set([...FEEDBACK_TYPES, ...items.map(item => item.type).filter(Boolean)])], [items]);
  const shown = useMemo(() => filterFeedback(items, filters).sort((a, b) => {
    const difference = (parseUtcDate(b.created_at)?.getTime() || 0) - (parseUtcDate(a.created_at)?.getTime() || 0);
    return sort === "newest" ? difference || b.id - a.id : -difference || a.id - b.id;
  }), [items, filters, sort]);
  const page = shown.slice(0, limit);
  const tabCounts = {
    active: items.filter(i => i.status !== "resolved").length,
    resolved: items.filter(i => i.status === "resolved").length,
    all: items.length,
  };
  const unansweredCount = items.filter(i => !i.developer_reply?.trim()).length;

  function changeFilters(patch) {
    setFilters(prev => ({ ...prev, ...patch })); setLimit(20); setSelected([]); setNotice("");
  }
  function toggleSelection(id) { setSelected(prev => prev.includes(id) ? prev.filter(value => value !== id) : [...prev, id]); }
  async function changeStatus(ids, status) {
    if (busyRef.current || !ids.length) return;
    busyRef.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const results = await Promise.allSettled(ids.map(id => updateFeedbackStatus(id, status)));
      const updated = new Map(results.filter(result => result.status === "fulfilled").map(result => [result.value.id, result.value]));
      const failed = ids.filter((_, index) => results[index].status === "rejected");
      setItems(prev => prev.map(item => updated.get(item.id) || item));
      setSelected(failed);
      if (failed.length) setError(`Не удалось обновить ${failed.length} обращений. Они остаются выделенными — можно повторить.`);
      setNotice(`Обновлено обращений: ${updated.size}`);
    } finally { busyRef.current = false; setBusy(false); }
  }
  async function sendReply(item) {
    const reply = replyDrafts[item.id]?.trim();
    if (busyRef.current || !reply) return;
    busyRef.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const updated = await replyToFeedback(item.id, reply);
      setItems(prev => prev.map(value => value.id === item.id ? updated : value));
      setReplyDrafts(prev => ({ ...prev, [item.id]: updated.developer_reply || "" }));
      setNotice(`Ответ на обращение #${item.id} отправлен`);
    } catch (err) { setError(err.message || "Не удалось отправить ответ"); }
    finally { busyRef.current = false; setBusy(false); }
  }

  const allOnPageSelected = page.length > 0 && page.every(item => selected.includes(item.id));

  return (
    <div className="app-wrapper">
      <div className="app">
        <header className="app-header">
          <div className="app-header-left">
            <Link to="/" className="back-link" aria-label="На главную">
              <ChevronIcon direction="left" size={18} />
            </Link>
          </div>
          <div className="app-header-center">ОБРАЩЕНИЯ</div>
          <div className="app-header-right" />
        </header>

        <main className="day-page-main">
          <div className="feedback-page-card feedback-admin-card fb-admin">
            <div className="fb-admin-head">
              <div className="ui-segmented fb-admin-tabs" role="group" aria-label="Статус обращений">
                {STATUS_TABS.map(tab => (
                  <button key={tab.status} type="button" disabled={busy}
                    aria-pressed={filters.status === tab.status}
                    onClick={() => changeFilters({ status: tab.status })}>
                    {tab.label}<span className="fb-admin-count">{tabCounts[tab.status]}</span>
                  </button>
                ))}
              </div>
              <button type="button" className="fb-admin-chip" disabled={busy}
                aria-pressed={filters.unanswered}
                onClick={() => changeFilters({ unanswered: !filters.unanswered })}>
                Без ответа<span className="fb-admin-count">{unansweredCount}</span>
              </button>
              <button type="button" className="fb-admin-refresh" disabled={loading || busy} onClick={loadFeedback}>
                Обновить
              </button>
            </div>

            <div className="fb-admin-filters">
              <input type="search" className="fb-admin-search" aria-label="Поиск обращений"
                placeholder="Поиск: текст, имя, контакт или номер" value={filters.query} disabled={busy}
                onChange={e => changeFilters({ query: e.target.value })} />
              <div className="fb-admin-filter-category">
                <CategoryPicker label="Категория обращения" value={filters.category} disabled={busy}
                  options={[{ value: "Все", title: "Все категории" }, ...categories.map(title => ({ value: title, title }))]}
                  onChange={category => changeFilters({ category })} />
              </div>
              <select className="fb-admin-type" aria-label="Тип обращения" value={filters.type} disabled={busy}
                onChange={e => changeFilters({ type: e.target.value })}>
                <option value="Все">Все типы</option>
                {types.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>

            {!loading && !!shown.length && (selected.length ? (
              <div className="admin-bulk-toolbar" role="group" aria-label="Действия с выбранными обращениями">
                <label className="ui-checkbox">
                  <input type="checkbox" aria-label="Выбрать показанные обращения" disabled={busy} checked={allOnPageSelected}
                    onChange={e => setSelected(e.target.checked ? page.map(item => item.id) : [])} />
                  Выбрано: {selected.length}
                </label>
                <div className="fb-admin-bulk-actions">
                  {STATUS_ACTIONS.map(([status, label]) => (
                    <button key={status} type="button" className="secondary-btn" disabled={busy}
                      onClick={() => changeStatus(selected, status)}>{label}</button>
                  ))}
                  <button type="button" className="fb-admin-link-btn" disabled={busy} onClick={() => setSelected([])}>Снять выделение</button>
                </div>
              </div>
            ) : (
              <div className="admin-list-toolbar">
                <label className="ui-checkbox">
                  <input type="checkbox" aria-label="Выбрать показанные обращения" disabled={busy} checked={false}
                    onChange={e => setSelected(e.target.checked ? page.map(item => item.id) : [])} />
                  Найдено: {shown.length}
                </label>
                <button type="button" className="fb-admin-link-btn" disabled={busy}
                  onClick={() => { setSort(value => value === "newest" ? "oldest" : "newest"); setLimit(20); setSelected([]); }}>
                  <ArrowIcon direction={sort === "newest" ? "down" : "up"} size={13} />
                  {sort === "newest" ? "Сначала новые" : "Сначала старые"}
                </button>
              </div>
            ))}

            {error && <div className="auth-error" role="alert">{error}</div>}
            {notice && <div className="feedback-success" role="status">{notice}</div>}

            {loading ? <p className="day-task-empty">Загрузка…</p> : !shown.length ? <p className="day-task-empty">По этим условиям обращений нет</p> : (
              <div className="feedback-inbox-list">
                {page.map(item => {
                  const hasReply = !!item.developer_reply?.trim();
                  const shots = item.screenshots?.length || 0;
                  const byline = [
                    item.name || "Анонимно",
                    item.contact,
                    shots ? `${shots} ${plural(shots, "скриншот", "скриншота", "скриншотов")}` : null,
                  ].filter(Boolean).join(" · ");
                  return (
                    <article key={item.id} className={"feedback-inbox-card admin-feedback-item" + (selected.includes(item.id) ? " is-selected" : "")}>
                      <label className="admin-item-select">
                        <input type="checkbox" aria-label={`Выбрать обращение #${item.id}`} disabled={busy}
                          checked={selected.includes(item.id)} onChange={() => toggleSelection(item.id)} />
                      </label>
                      <details>
                        <summary>
                          <div className="fb-item-top">
                            <span className="admin-item-number">#{item.id}</span>
                            <span className={`fb-item-status fb-item-status--${statusTone(item.status)}`}>{FEEDBACK_STATUSES[item.status] || item.status}</span>
                            <span className="fb-item-meta">{[item.type, item.category].filter(Boolean).join(" · ")}</span>
                            {hasReply && <span className="fb-item-replied">есть ответ</span>}
                            <time className="feedback-inbox-date">{formatUtcDateTime(item.created_at)}</time>
                            <ChevronIcon direction="down" size={14} className="fb-item-chevron" />
                          </div>
                          <p className="admin-message-preview">{item.message}</p>
                          <span className="admin-item-byline">{byline}</span>
                        </summary>

                        <div className="feedback-inbox-message">{item.message}</div>
                        {!!shots && (
                          <div className="feedback-screenshots-view-grid">
                            {item.screenshots.map((src, index) => (
                              <a key={src} href={`/uploads/${src}`} target="_blank" rel="noreferrer">
                                <img src={`/uploads/${src}`} alt={`Скриншот ${index + 1}`} className="feedback-screenshots-view-img" loading="lazy" />
                              </a>
                            ))}
                          </div>
                        )}
                        <div className="feedback-reply-block">
                          {item.developer_reply && (
                            <div className="feedback-reply-view">
                              <div className="feedback-reply-text">{item.developer_reply}</div>
                              <time className="feedback-reply-date">{formatUtcDateTime(item.developer_replied_at)}</time>
                            </div>
                          )}
                          <textarea rows={3} className="feedback-reply-textarea" aria-label="Ответ пользователю" disabled={busy}
                            placeholder="Ответ пользователю — появится в обращении и уведомлениях"
                            value={replyDrafts[item.id] || ""}
                            onChange={e => setReplyDrafts(prev => ({ ...prev, [item.id]: e.target.value }))} />
                          <div className="fb-item-actions">
                            <button type="button" className="primary-btn"
                              disabled={busy || !replyDrafts[item.id]?.trim() || replyDrafts[item.id]?.trim() === item.developer_reply?.trim()}
                              onClick={() => sendReply(item)}>
                              {hasReply ? "Обновить ответ" : "Ответить"}
                            </button>
                            <div className="fb-item-status-actions">
                              {STATUS_ACTIONS.filter(([status]) => status !== item.status).map(([status, label]) => (
                                <button type="button" key={status} className="secondary-btn" disabled={busy}
                                  onClick={() => changeStatus([item.id], status)}>{label}</button>
                              ))}
                            </div>
                          </div>
                        </div>
                      </details>
                    </article>
                  );
                })}
              </div>
            )}

            {!loading && shown.length > page.length && (
              <div className="ui-pagination">
                <span>Показано {page.length} из {shown.length}</span>
                <button type="button" className="secondary-btn" disabled={busy} onClick={() => setLimit(value => value + 20)}>Показать ещё</button>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
