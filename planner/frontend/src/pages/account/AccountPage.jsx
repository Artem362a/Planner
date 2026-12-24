import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  deleteAccount,
  exportAccountData,
  fetchSessions,
  removeToken,
  revokeOtherSessions,
  revokeSession,
  updateDayStart,
  updateHomeSettings,
  updateReminderSettings,
  updatePassword,
  updateProfile,
  updateTheme,
  uploadAvatar,
  fetchTelegramStatus,
  requestTelegramLinkCode,
  unlinkTelegram,
} from "../../api/auth";
import { fetchCategories } from "../../api/tasks";
import CategoryManagerModal from "../../components/categories/CategoryManagerModal";
import { actionErrorText } from "../../utils/actionError";
import { formatUtcDateTime } from "../../utils/dates";
import ScheduleSettings from "../../components/schedule/ScheduleSettings";
import { ChevronIcon } from "../../components/icons";

const MAX_AVATAR_SIZE = 2 * 1024 * 1024;

const PRESET_AVATARS = [
  { id: "sunrise", label: "Рассвет", value: "preset:sunrise:#ff8a65:#ffd166" },
  { id: "mint", label: "Мята", value: "preset:mint:#2dd4bf:#b8f7d4" },
  { id: "violet", label: "Фиолетовый", value: "preset:violet:#7c3aed:#c4b5fd" },
  { id: "sky", label: "Небо", value: "preset:sky:#38bdf8:#dbeafe" },
  { id: "berry", label: "Ягода", value: "preset:berry:#db2777:#fecdd3" },
  { id: "forest", label: "Лес", value: "preset:forest:#16a34a:#bbf7d0" },
];

const THEME_OPTIONS = [
  { value: "light", label: "Светлая" },
  { value: "dark", label: "Тёмная (в разработке)" },
];

const HOME_OPTIONS = [
  {
    field: "home_titles_hidden",
    label: "Скрыть названия карточек",
    hint: "«Расписание на день», «Цели» и другие большие надписи",
    summary: "без названий",
  },
  {
    field: "home_cards_clickable",
    label: "Открывать нажатием на карточку",
    hint: "Вместо кнопок «Открыть» — нажатие на пустое место",
    summary: "без кнопок «Открыть»",
  },
  {
    field: "home_tabs_hidden",
    label: "Скрыть «Таймлайн / Важное»",
    hint: "В карточке дня останется только таймлайн",
    summary: "без «Таймлайн / Важное»",
  },
];

function avatarStyle(avatar) {
  if (!avatar?.startsWith("preset:")) return {};

  const [, , colorA, colorB] = avatar.split(":");
  return {
    background: `linear-gradient(135deg, ${colorA}, ${colorB})`,
  };
}

function AvatarPreview({ avatar, username, size = "large" }) {
  const initial = (username || "U").slice(0, 1).toUpperCase();

  if (avatar && !avatar.startsWith("preset:")) {
    return (
      <div className={`account-avatar-preview account-avatar-preview--${size}`}>
        <img src={avatar} alt="" />
      </div>
    );
  }

  return (
    <div
      className={`account-avatar-preview account-avatar-preview--${size}`}
      style={avatarStyle(avatar)}
    >
      <span>{initial}</span>
    </div>
  );
}

const formatSessionDate = formatUtcDateTime;

function shortenUserAgent(ua) {
  if (!ua) return "Неизвестное устройство";
  // Pick a coarse browser + OS label out of the User-Agent string.
  const browser =
    /Edg\/[\d.]+/.test(ua)
      ? "Edge"
      : /Chrome\/[\d.]+/.test(ua)
      ? "Chrome"
      : /Firefox\/[\d.]+/.test(ua)
      ? "Firefox"
      : /Safari\/[\d.]+/.test(ua)
      ? "Safari"
      : "Браузер";
  const os = /Windows NT/.test(ua)
    ? "Windows"
    : /Mac OS X/.test(ua)
    ? "macOS"
    : /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Linux/.test(ua)
    ? "Linux"
    : "ОС";
  return `${browser} · ${os}`;
}

// Редкие/чувствительные секции (пароль, сессии, удаление) прячем под
// заголовок-тумблер: на мобилках развёрнутые они съедают половину страницы.
function CollapsibleSection({
  title,
  description,
  summary,
  danger = false,
  as = "div",
  onSubmit,
  expandOnDesktop = false,
  children,
}) {
  const [open, setOpen] = useState(false);
  const [desktop, setDesktop] = useState(() => window.matchMedia("(min-width: 1001px)").matches);
  useEffect(() => {
    if (!expandOnDesktop) return;
    const media = window.matchMedia("(min-width: 1001px)");
    const onChange = () => setDesktop(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [expandOnDesktop]);
  const desktopExpanded = expandOnDesktop && desktop;
  const expanded = open || desktopExpanded;
  const Toggle = desktopExpanded ? "div" : "button";
  const Tag = as;

  return (
    <Tag
      className={
        "account-section account-section--collapsible" +
        (danger ? " account-section--danger" : "")
      }
      onSubmit={onSubmit}
    >
      <Toggle
        type={desktopExpanded ? undefined : "button"}
        className="account-section-toggle"
        onClick={desktopExpanded ? undefined : () => setOpen((prev) => !prev)}
        aria-expanded={desktopExpanded ? undefined : expanded}
      >
        <div className="account-section-info">
          <h2>{title}</h2>
          {!expanded && summary && <span className="account-section-summary">{summary}</span>}
          {expanded && description && <p>{description}</p>}
        </div>
        {!desktopExpanded && <span
          className={
            "account-section-chevron" +
            (open ? " account-section-chevron--open" : "")
          }
          aria-hidden="true"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </span>}
      </Toggle>

      {expanded && <div className="account-section-controls">{children}</div>}
    </Tag>
  );
}

function AccountPage({ user, onUserUpdate }) {
  const navigate = useNavigate();

  const [username, setUsername] = useState(user?.username || "");
  const [avatar, setAvatar] = useState(user?.avatar || PRESET_AVATARS[0].value);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [profileStatus, setProfileStatus] = useState("");
  const [passwordStatus, setPasswordStatus] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);

  const [theme, setTheme] = useState(user?.theme || "light");
  const [themeStatus, setThemeStatus] = useState("");
  const [homeStatus, setHomeStatus] = useState("");
  const [homeSaving, setHomeSaving] = useState(false);

  const [dayStart, setDayStart] = useState(user?.default_day_start_time || "06:00");
  const [dayStartSaving, setDayStartSaving] = useState(false);
  const [dayStartStatus, setDayStartStatus] = useState("");

  const [remSettings, setRemSettings] = useState({
    task_reminder_lead_min: user?.task_reminder_lead_min ?? 10,
    reminder_repeat_min: user?.reminder_repeat_min ?? 30,
    reminder_repeat_max: user?.reminder_repeat_max ?? 3,
    goal_deadline_days: user?.goal_deadline_days ?? 3,
  });
  const [remSettingsSaving, setRemSettingsSaving] = useState(false);
  const [remSettingsStatus, setRemSettingsStatus] = useState("");

  const [categoriesMap, setCategoriesMap] = useState({});
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoriesLoadError, setCategoriesLoadError] = useState(false);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  const [exportStatus, setExportStatus] = useState("");

  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsStatus, setSessionsStatus] = useState("");

  const [tgLinked, setTgLinked] = useState(false);
  const [tgBotUsername, setTgBotUsername] = useState("");
  const [tgCode, setTgCode] = useState("");
  const [tgDeepLink, setTgDeepLink] = useState("");
  const [tgStatus, setTgStatus] = useState("");
  const [tgLoading, setTgLoading] = useState(true);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteStatus, setDeleteStatus] = useState("");
  const [deleting, setDeleting] = useState(false);

  const selectedPreset = useMemo(
    () => PRESET_AVATARS.find((item) => item.value === avatar),
    [avatar]
  );

  // Every save replaces the whole user object, so each form follows only its own
  // fields: otherwise saving one section would drop unsaved input in the others.
  useEffect(() => {
    setUsername(user?.username || "");
  }, [user?.username]);

  useEffect(() => {
    setAvatar(user?.avatar || PRESET_AVATARS[0].value);
  }, [user?.avatar]);

  useEffect(() => {
    setTheme(user?.theme || "light");
  }, [user?.theme]);

  useEffect(() => {
    setDayStart(user?.default_day_start_time || "06:00");
  }, [user?.default_day_start_time]);

  useEffect(() => {
    setRemSettings({
      task_reminder_lead_min: user?.task_reminder_lead_min ?? 10,
      reminder_repeat_min: user?.reminder_repeat_min ?? 30,
      reminder_repeat_max: user?.reminder_repeat_max ?? 3,
      goal_deadline_days: user?.goal_deadline_days ?? 3,
    });
  }, [
    user?.task_reminder_lead_min,
    user?.reminder_repeat_min,
    user?.reminder_repeat_max,
    user?.goal_deadline_days,
  ]);

  useEffect(() => {
    fetchCategories()
      .then((rows) => {
        const map = {};
        for (const row of rows || []) {
          map[row.key] = row;
        }
        setCategoriesMap(map);
      })
      .catch(() => setCategoriesLoadError(true))
      .finally(() => setCategoriesLoading(false));
  }, []);

  useEffect(() => {
    loadSessions();
  }, []);

  useEffect(() => {
    loadTelegramStatus();
  }, []);

  function loadTelegramStatus() {
    setTgLoading(true);
    setTgStatus("");
    fetchTelegramStatus()
      .then((data) => {
        setTgLinked(!!data?.linked);
        setTgBotUsername(data?.bot_username || "");
      })
      .catch(() => setTgStatus("Не удалось проверить подключение"))
      .finally(() => setTgLoading(false));
  }

  async function handleTelegramConnect() {
    setTgLoading(true);
    setTgStatus("");
    try {
      const data = await requestTelegramLinkCode();
      setTgCode(data?.code || "");
      setTgDeepLink(data?.deep_link || "");
      setTgBotUsername(data?.bot_username || tgBotUsername);
    } catch (err) {
      setTgStatus(err.message || "Не удалось получить код");
    } finally {
      setTgLoading(false);
    }
  }

  async function handleTelegramUnlink() {
    setTgLoading(true);
    setTgStatus("");
    try {
      await unlinkTelegram();
      setTgLinked(false);
      setTgCode("");
      setTgDeepLink("");
      setTgStatus("Telegram отвязан");
    } catch (err) {
      setTgStatus(err.message || "Не удалось отвязать");
    } finally {
      setTgLoading(false);
    }
  }

  function loadSessions() {
    setSessionsLoading(true);
    fetchSessions()
      .then((rows) => setSessions(Array.isArray(rows) ? rows : []))
      .catch((err) => setSessionsStatus(err.message || "Не удалось загрузить сессии"))
      .finally(() => setSessionsLoading(false));
  }

  async function reloadCategories() {
    try {
      const rows = await fetchCategories();
      const map = {};
      for (const row of rows || []) {
        map[row.key] = row;
      }
      setCategoriesMap(map);
    } catch {
      // ignore
    }
  }

  async function handleProfileSubmit(event) {
    event.preventDefault();
    setProfileStatus("");
    setProfileSaving(true);

    try {
      const updated = await updateProfile({ username, avatar });
      // The server trims the name, so the saved value may equal the previous one.
      setUsername(updated.username || "");
      setAvatar(updated.avatar || PRESET_AVATARS[0].value);
      onUserUpdate?.(updated);
      setProfileStatus("Профиль обновлён");
    } catch (error) {
      setProfileStatus(error.message || "Не удалось обновить профиль");
    } finally {
      setProfileSaving(false);
    }
  }

  async function handlePasswordSubmit(event) {
    event.preventDefault();
    setPasswordStatus("");

    if (newPassword !== repeatPassword) {
      setPasswordStatus("Новые пароли не совпадают");
      return;
    }

    setPasswordSaving(true);

    try {
      await updatePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setRepeatPassword("");
      setPasswordStatus("Пароль обновлён");
    } catch (error) {
      setPasswordStatus(error.message || "Не удалось обновить пароль");
    } finally {
      setPasswordSaving(false);
    }
  }

  async function handleUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setProfileStatus("Выберите изображение");
      return;
    }

    if (file.size > MAX_AVATAR_SIZE) {
      setProfileStatus("Картинка слишком большая. Максимум 2 МБ");
      return;
    }

    setProfileStatus("");
    setProfileSaving(true);

    try {
      const updated = await uploadAvatar(file);
      setAvatar(updated.avatar || PRESET_AVATARS[0].value);
      onUserUpdate?.(updated);
      setProfileStatus("Аватарка загружена");
    } catch (error) {
      setProfileStatus(error.message || "Не удалось загрузить аватарку");
    } finally {
      setProfileSaving(false);
      event.target.value = "";
    }
  }

  async function handleThemeChange(nextValue) {
    setTheme(nextValue);
    setThemeStatus("");
    try {
      const updated = await updateTheme(nextValue);
      onUserUpdate?.(updated);
      setThemeStatus("Тема обновлена");
    } catch (err) {
      setThemeStatus(err.message || "Не удалось обновить тему");
      setTheme(user?.theme || "light");
    }
  }

  async function handleHomeSettingChange(field, value) {
    setHomeStatus("");
    setHomeSaving(true);
    try {
      onUserUpdate?.(await updateHomeSettings({ [field]: value }));
    } catch (err) {
      setHomeStatus(actionErrorText(err, "Не удалось сохранить настройку"));
    } finally {
      setHomeSaving(false);
    }
  }

  async function handleDayStartSubmit(event) {
    event.preventDefault();
    setDayStartStatus("");
    setDayStartSaving(true);
    try {
      const updated = await updateDayStart(dayStart);
      setDayStart(updated.default_day_start_time || "06:00");
      onUserUpdate?.(updated);
      setDayStartStatus("Время начала дня сохранено");
    } catch (err) {
      setDayStartStatus(err.message || "Не удалось сохранить");
    } finally {
      setDayStartSaving(false);
    }
  }

  function setRemSettingField(field, rawValue) {
    setRemSettings((prev) => ({ ...prev, [field]: rawValue }));
  }

  async function handleReminderSettingsSubmit(event) {
    event.preventDefault();
    setRemSettingsStatus("");
    setRemSettingsSaving(true);
    try {
      const payload = {
        task_reminder_lead_min: Number(remSettings.task_reminder_lead_min) || 0,
        reminder_repeat_min: Number(remSettings.reminder_repeat_min) || 0,
        reminder_repeat_max: Number(remSettings.reminder_repeat_max) || 0,
        goal_deadline_days: Number(remSettings.goal_deadline_days) || 0,
      };
      const updated = await updateReminderSettings(payload);
      setRemSettings({
        task_reminder_lead_min: updated.task_reminder_lead_min ?? 10,
        reminder_repeat_min: updated.reminder_repeat_min ?? 30,
        reminder_repeat_max: updated.reminder_repeat_max ?? 3,
        goal_deadline_days: updated.goal_deadline_days ?? 3,
      });
      onUserUpdate?.(updated);
      setRemSettingsStatus("Настройки напоминаний сохранены");
    } catch (err) {
      setRemSettingsStatus(err.message || "Не удалось сохранить");
    } finally {
      setRemSettingsSaving(false);
    }
  }

  async function handleExport() {
    setExportStatus("");
    try {
      const payload = await exportAccountData();
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const stamp = new Date().toISOString().slice(0, 10);
      a.download = `dayplan-export-${user?.username || "user"}-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportStatus("Архив сохранён");
    } catch (err) {
      setExportStatus(err.message || "Не удалось экспортировать данные");
    }
  }

  async function handleRevokeSession(sessionId) {
    try {
      await revokeSession(sessionId);
      loadSessions();
    } catch (err) {
      setSessionsStatus(err.message || "Не удалось завершить сессию");
    }
  }

  async function handleRevokeOthers() {
    if (!window.confirm("Завершить все остальные сессии?")) return;
    try {
      const res = await revokeOtherSessions();
      setSessionsStatus(res.message || "Готово");
      loadSessions();
    } catch (err) {
      setSessionsStatus(err.message || "Не удалось завершить сессии");
    }
  }

  async function handleDeleteSubmit(event) {
    event.preventDefault();
    setDeleteStatus("");
    setDeleting(true);
    try {
      await deleteAccount(deletePassword);
      removeToken();
      navigate("/login", { replace: true });
      window.location.reload();
    } catch (err) {
      setDeleteStatus(err.message || "Не удалось удалить аккаунт");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="app-wrapper">
      <div className="app">
        <header className="app-header">
          <div className="app-header-left">
            <Link to="/" className="back-link" aria-label="На главную">
              <ChevronIcon direction="left" size={18} />
            </Link>
          </div>

          <div className="app-header-center">АККАУНТ</div>

          <div className="app-header-right" />
        </header>

        <main className="account-page-main">
          <section className="account-shell">
            <div className="account-profile-panel">
            <div className="account-profile-band">
              <AvatarPreview avatar={avatar} username={username} />

              <div className="account-profile-copy">
                <span>Профиль</span>
                <h1>{username || "Пользователь"}</h1>
                <p>{user?.email}</p>
              </div>
            </div>

            <div className="account-profile-editor">
              <CollapsibleSection
                as="form"
                expandOnDesktop
                onSubmit={handleProfileSubmit}
                title="Ник и аватарка"
                summary={user?.username}
                description={selectedPreset?.label || "Своё изображение"}
              >
                  <label className="account-field">
                    <span>Ник</span>
                    <input
                      value={username}
                      onChange={(event) => setUsername(event.target.value)}
                      minLength={2}
                      required
                    />
                  </label>

                  <div className="account-avatar-picker" aria-label="Выбор аватарки">
                    {PRESET_AVATARS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={
                          "account-avatar-option" +
                          (avatar === item.value ? " account-avatar-option--active" : "")
                        }
                        onClick={() => setAvatar(item.value)}
                        title={item.label}
                      >
                        <AvatarPreview avatar={item.value} username={username} size="small" />
                      </button>
                    ))}
                  </div>

                  <label className="account-upload">
                    <input type="file" accept="image/*" onChange={handleUpload} />
                    <span>Загрузить своё изображение до 2 МБ</span>
                  </label>

                  <button type="submit" className="account-primary-btn" disabled={profileSaving}>
                    {profileSaving ? "Сохраняем..." : "Сохранить профиль"}
                  </button>

                  {profileStatus && <div className="account-status">{profileStatus}</div>}
              </CollapsibleSection>
            </div>
            </div>

            <div className="account-settings">
              <CollapsibleSection
                title="Тема оформления"
                summary={user?.theme === "dark" ? "Тёмная" : "Светлая"}
                description="Применяется ко всему интерфейсу и синхронизируется между устройствами"
              >
                  <div className="account-theme-row">
                    {THEME_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={
                          "account-theme-btn" +
                          (theme === opt.value ? " account-theme-btn--active" : "")
                        }
                        onClick={() => handleThemeChange(opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {themeStatus && <div className="account-status">{themeStatus}</div>}
              </CollapsibleSection>

              <CollapsibleSection
                title="Главная страница"
                summary={
                  HOME_OPTIONS.filter(({ field }) => user?.[field]).map(({ summary }) => summary).join(", ") ||
                  "Обычный вид"
                }
                description="Как выглядят карточки дня, месяца, недели и целей"
              >
                  {HOME_OPTIONS.map(({ field, label, hint }) => (
                    <label key={field} className="exp-switch account-switch-row">
                      <span className="account-switch-text">
                        {label}
                        <small>{hint}</small>
                      </span>
                      <input
                        type="checkbox"
                        name={field}
                        checked={Boolean(user?.[field])}
                        disabled={homeSaving}
                        onChange={(event) => handleHomeSettingChange(field, event.target.checked)}
                      />
                      <span className="exp-switch-track" aria-hidden="true">
                        <span className="exp-switch-thumb" />
                      </span>
                    </label>
                  ))}
                  {homeStatus && <div className="account-status" role="alert">{homeStatus}</div>}
              </CollapsibleSection>

              <CollapsibleSection
                as="form"
                onSubmit={handleDayStartSubmit}
                title="Время начала дня"
                summary={(user?.default_day_start_time || "06:00").slice(0, 5)}
                description="Используется по умолчанию для новых дней в плане. Каждый день можно править отдельно."
              >
                  <label className="account-field">
                    <span>Время</span>
                    <input
                      type="time"
                      value={dayStart}
                      onChange={(event) => setDayStart(event.target.value)}
                      required
                    />
                  </label>

                  <button type="submit" className="account-primary-btn" disabled={dayStartSaving}>
                    {dayStartSaving ? "Сохраняем..." : "Сохранить"}
                  </button>

                  {dayStartStatus && <div className="account-status">{dayStartStatus}</div>}
              </CollapsibleSection>

              <CollapsibleSection
                as="form"
                onSubmit={handleReminderSettingsSubmit}
                title="Напоминания"
                description="Настройки напоминаний для новых задач и целей. Повторы отправляются в Telegram, если не ответить."
                summary={`Задачи: за ${user?.task_reminder_lead_min ?? 10} мин · Цели: за ${user?.goal_deadline_days ?? 3} дн`}
              >
                  <label className="account-field">
                    <span>Напоминать до начала задачи, минут (0 — в начале)</span>
                    <input
                      type="number"
                      min={0}
                      max={1440}
                      value={remSettings.task_reminder_lead_min}
                      onChange={(e) =>
                        setRemSettingField("task_reminder_lead_min", e.target.value)
                      }
                      required
                    />
                  </label>

                  <label className="account-field">
                    <span>Повторять без ответа каждые, минут (0 — выключить)</span>
                    <input
                      type="number"
                      min={0}
                      max={1440}
                      value={remSettings.reminder_repeat_min}
                      onChange={(e) =>
                        setRemSettingField("reminder_repeat_min", e.target.value)
                      }
                      required
                    />
                  </label>

                  <label className="account-field">
                    <span>Максимум повторов</span>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      value={remSettings.reminder_repeat_max}
                      onChange={(e) =>
                        setRemSettingField("reminder_repeat_max", e.target.value)
                      }
                      required
                    />
                  </label>

                  <label className="account-field">
                    <span>Предупреждать о дедлайне за, дней (0 — выключить)</span>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={remSettings.goal_deadline_days}
                      onChange={(e) =>
                        setRemSettingField("goal_deadline_days", e.target.value)
                      }
                      required
                    />
                  </label>

                  <button
                    type="submit"
                    className="account-primary-btn"
                    disabled={remSettingsSaving}
                  >
                    {remSettingsSaving ? "Сохраняем..." : "Сохранить"}
                  </button>

                  {remSettingsStatus && (
                    <div className="account-status">{remSettingsStatus}</div>
                  )}
              </CollapsibleSection>

              <CollapsibleSection
                title="Категории задач"
                summary={categoriesLoading ? "Загружаем…" : categoriesLoadError ? "Не удалось загрузить категории" : `Категорий: ${Object.keys(categoriesMap).length}`}
                description={`${Object.keys(categoriesMap).length} категорий. Управляй цветом, иконкой и названием.`}
              >
                  <button
                    type="button"
                    className="account-primary-btn"
                    onClick={() => setIsCategoryModalOpen(true)}
                  >
                    Открыть управление категориями
                  </button>
              </CollapsibleSection>

              <CollapsibleSection
                title="Telegram-бот"
                summary={tgLoading ? "Проверяем подключение…" : tgStatus === "Не удалось проверить подключение" ? tgStatus : tgLinked ? "Подключён" : "Не подключён"}
                description="Подключи бота к аккаунту: отправляй ему задачи во «Входящие», получай план на день и напоминания из этого планировщика прямо в Telegram."
              >
                  {tgLinked ? (
                    <>
                      <div className="account-status">✅ Telegram подключён</div>
                      <button
                        type="button"
                        className="account-primary-btn account-primary-btn--secondary"
                        onClick={handleTelegramUnlink}
                        disabled={tgLoading}
                      >
                        Отвязать Telegram
                      </button>
                    </>
                  ) : tgCode ? (
                    <>
                      <p className="account-status">
                        Открой бота и привяжи аккаунт. Код действует 15 минут.
                      </p>
                      {tgDeepLink && (
                        <a
                          className="account-primary-btn"
                          href={tgDeepLink}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Открыть бота и привязать
                        </a>
                      )}
                      <div className="account-status">
                        Код для команды <code>/start {tgCode}</code>:{" "}
                        <strong>{tgCode}</strong>
                      </div>
                      <button
                        type="button"
                        className="account-primary-btn account-primary-btn--secondary"
                        onClick={loadTelegramStatus}
                        disabled={tgLoading}
                      >
                        Я привязал — проверить
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="account-primary-btn"
                      onClick={handleTelegramConnect}
                      disabled={tgLoading}
                    >
                      Подключить Telegram
                    </button>
                  )}
                  {tgStatus && <div className="account-status">{tgStatus}</div>}
              </CollapsibleSection>

              <CollapsibleSection
                as="form"
                onSubmit={handlePasswordSubmit}
                title="Смена пароля"
                description="Не короче 8 символов, не только цифры и не простая последовательность"
              >
                  <label className="account-field">
                    <span>Текущий пароль</span>
                    <input
                      type="password"
                      value={currentPassword}
                      onChange={(event) => setCurrentPassword(event.target.value)}
                      required
                    />
                  </label>

                  <label className="account-field">
                    <span>Новый пароль</span>
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      minLength={8}
                      maxLength={128}
                      required
                    />
                  </label>

                  <label className="account-field">
                    <span>Повтор нового пароля</span>
                    <input
                      type="password"
                      value={repeatPassword}
                      onChange={(event) => setRepeatPassword(event.target.value)}
                      minLength={8}
                      maxLength={128}
                      required
                    />
                  </label>

                  <button type="submit" className="account-primary-btn" disabled={passwordSaving}>
                    {passwordSaving ? "Обновляем..." : "Обновить пароль"}
                  </button>

                  {passwordStatus && <div className="account-status">{passwordStatus}</div>}
              </CollapsibleSection>

              <CollapsibleSection
                title="Импорт расписания"
                description="Только для студентов SSAU — пары из университета в плане на день и отдельном расписании недели."
              >
                <ScheduleSettings />
              </CollapsibleSection>

              <CollapsibleSection
                title="Экспорт данных"
                description="Скачать архив со всеми задачами, целями, категориями и настройками — в JSON."
              >
                  <button type="button" className="account-primary-btn" onClick={handleExport}>
                    Скачать архив
                  </button>
                  {exportStatus && <div className="account-status">{exportStatus}</div>}
              </CollapsibleSection>

              <CollapsibleSection
                title="Активные сессии"
                summary={sessionsLoading ? "Загружаем…" : `Устройств: ${sessions.length}`}
                description="Устройства и браузеры, в которых ты сейчас залогинен. Можно завершить любую сессию."
              >
                  {sessionsLoading && <div className="account-status">Загрузка...</div>}

                  {!sessionsLoading && sessions.length === 0 && (
                    <div className="account-status">Сессий нет</div>
                  )}

                  {!sessionsLoading && sessions.length > 0 && (
                    <ul className="account-sessions-list">
                      {sessions.map((s) => (
                        <li
                          key={s.id}
                          className={
                            "account-session" +
                            (s.is_current ? " account-session--current" : "")
                          }
                        >
                          <div className="account-session-main">
                            <div className="account-session-title">
                              {shortenUserAgent(s.user_agent)}
                              {s.is_current && (
                                <span className="account-session-badge">текущая</span>
                              )}
                            </div>
                            <div className="account-session-meta">
                              <span>IP: {s.ip_address || "—"}</span>
                              <span>Вход: {formatSessionDate(s.created_at)}</span>
                              <span>Активность: {formatSessionDate(s.last_seen_at)}</span>
                            </div>
                          </div>
                          {!s.is_current && (
                            <button
                              type="button"
                              className="account-session-revoke"
                              onClick={() => handleRevokeSession(s.id)}
                            >
                              Завершить
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {sessions.length > 1 && (
                    <button
                      type="button"
                      className="account-primary-btn account-primary-btn--secondary"
                      onClick={handleRevokeOthers}
                    >
                      Выйти со всех других устройств
                    </button>
                  )}

                  {sessionsStatus && <div className="account-status">{sessionsStatus}</div>}
              </CollapsibleSection>

              <CollapsibleSection
                danger
                title="Удаление аккаунта"
                description="Аккаунт и все связанные данные удаляются безвозвратно. Перед удалением рекомендуем скачать архив."
              >
                  {!deleteOpen ? (
                    <button
                      type="button"
                      className="account-danger-btn"
                      onClick={() => setDeleteOpen(true)}
                    >
                      Удалить аккаунт
                    </button>
                  ) : (
                    <form onSubmit={handleDeleteSubmit}>
                      <label className="account-field">
                        <span>Подтверди паролем</span>
                        <input
                          type="password"
                          value={deletePassword}
                          onChange={(event) => setDeletePassword(event.target.value)}
                          required
                        />
                      </label>

                      <div className="account-danger-row">
                        <button
                          type="button"
                          className="account-primary-btn account-primary-btn--secondary"
                          onClick={() => {
                            setDeleteOpen(false);
                            setDeletePassword("");
                            setDeleteStatus("");
                          }}
                          disabled={deleting}
                        >
                          Отмена
                        </button>

                        <button
                          type="submit"
                          className="account-danger-btn"
                          disabled={deleting}
                        >
                          {deleting ? "Удаляем..." : "Удалить навсегда"}
                        </button>
                      </div>

                      {deleteStatus && <div className="account-status">{deleteStatus}</div>}
                    </form>
                  )}
              </CollapsibleSection>
            </div>
          </section>
        </main>
      </div>

      {isCategoryModalOpen && (
        <CategoryManagerModal
          categories={categoriesMap}
          onClose={() => setIsCategoryModalOpen(false)}
          onCategoriesChanged={reloadCategories}
        />
      )}
    </div>
  );
}

export default AccountPage;
