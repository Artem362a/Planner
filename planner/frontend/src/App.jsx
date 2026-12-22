import React from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  Navigate,
  useLocation,
} from "react-router-dom";
import FeedbackPage from "./pages/feedback/FeedbackPage";
import DayOverview from "./components/planning/day/DayOverview";
import MonthCalendar from "./components/planning/month/MonthCalendar";
import WeekPlannerPage from "./pages/planning/WeekPlannerPage";
import WeekPlan from "./components/planning/week/week_plan";
import Targets from "./components/goals/Targets";
import DayPlannerPage from "./pages/planning/DayPlannerPage";
import LoginPage from "./pages/auth/LoginPage";
import LegalDocumentPage from "./pages/auth/LegalDocumentPage";
import RegisterPage from "./pages/auth/RegisterPage";
import AboutPage from "./pages/about/AboutPage";
import FeedbackInboxPage from "./pages/feedback/FeedbackInboxPage";
import NotificationSendPage from "./pages/notifications/NotificationSendPage";
import {
  fetchMe,
  getToken,
  removeToken,
  revokeCurrentSession,
} from "./api/auth";
import "./index.css";
import VerifyEmailPage from "./pages/auth/VerifyEmailPage";
import GoalsPage from "./pages/goals/GoalsPage";
import NotificationsBell from "./components/NotificationsBell";
import AccountPage from "./pages/account/AccountPage";
import StatisticsPage from "./pages/statistics/StatisticsPage";
import InboxPage from "./pages/inbox/InboxPage";
import LandingPage from "./pages/landing/LandingPage";
import ExperimentalFeaturesPage from "./pages/experimental/ExperimentalFeaturesPage";
import OAuthConsentPage from "./pages/experimental/OAuthConsentPage";
import { ArrowIcon } from "./components/icons";

function applyTheme(theme) {
  // 'system' was removed from the UI; legacy localStorage values fall back to light.
  const resolved = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", resolved);
}

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseLocalDate(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function getAvatarStyle(avatar) {
  if (!avatar?.startsWith("preset:")) {
    return {};
  }

  const [, , colorA, colorB] = avatar.split(":");
  return {
    background: `linear-gradient(135deg, ${colorA}, ${colorB})`,
  };
}

function UserAvatar({ user }) {
  const avatar = user?.avatar;

  if (avatar && !avatar.startsWith("preset:")) {
    return (
      <div className="side-menu-avatar side-menu-avatar--image">
        <img src={avatar} alt="" />
      </div>
    );
  }

  return (
    <div className="side-menu-avatar" style={getAvatarStyle(avatar)}>
      {(user?.username || user?.email || "U").slice(0, 1).toUpperCase()}
    </div>
  );
}

const Home = ({ user, onLogout }) => {
  const [selectedDay, setSelectedDay] = React.useState(() =>
    formatLocalDate(new Date())
  );
  const [menuOpen, setMenuOpen] = React.useState(false);
  const menuTriggerRef = React.useRef(null);
  const menuCloseRef = React.useRef(null);

  function closeMenu() {
    setMenuOpen(false);
    menuTriggerRef.current?.focus();
  }

  React.useEffect(() => {
    if (!menuOpen) return;
    menuCloseRef.current?.focus();

    function handleKeyDown(event) {
      if (event.key === "Escape") closeMenu();
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [menuOpen]);

  const selectedDate = React.useMemo(
    () => parseLocalDate(selectedDay),
    [selectedDay]
  );

  const now = new Date();
  const dateString = now.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const timeString = now.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="app-wrapper app-wrapper--home">
      {menuOpen && (
        <div
          className="side-menu-backdrop"
          onClick={closeMenu}
        />
      )}

      <aside
        id="side-menu"
        className={`side-menu ${menuOpen ? "open" : ""}`}
        inert={!menuOpen}
      >
        <div className="side-menu-header">
          {/* Шапка целиком ведёт в аккаунт — тап по аватарке/имени привычнее,
              чем отдельный пункт меню. */}
          <Link
            to="/account"
            className="side-menu-user-block"
            onClick={() => setMenuOpen(false)}
          >
            <UserAvatar user={user} />

            <div className="side-menu-user-info">
              <div className="side-menu-user-name">
                {user?.username || "Пользователь"}
              </div>
              <div className="side-menu-user-email">{user?.email}</div>
            </div>
          </Link>

          {/* Стрелка вместо крестика: крестик рядом с профилем читался как
              «выйти из аккаунта». */}
          <button
            ref={menuCloseRef}
            type="button"
            className="side-menu-close"
            onClick={closeMenu}
            aria-label="Закрыть меню"
          >
            <ArrowIcon direction="left" size={20} />
          </button>
        </div>

        <nav className="side-menu-nav">
          <Link to="/account" onClick={() => setMenuOpen(false)}>
            Аккаунт
          </Link>
          <Link to="/inbox" onClick={() => setMenuOpen(false)}>
            Входящие
          </Link>
          <Link to="/statistics" onClick={() => setMenuOpen(false)}>
            Статистика
          </Link>
          <Link to="/about" onClick={() => setMenuOpen(false)}>
            О нас
          </Link>
          <Link to="/feedback" onClick={() => setMenuOpen(false)}>
            Обратная связь
          </Link>

          {user?.role === "developer" && (
            <>
              <Link to="/notifications/send" onClick={() => setMenuOpen(false)}>
                Отправка уведомлений
              </Link>

              <Link to="/feedback-inbox" onClick={() => setMenuOpen(false)}>
                Отзывы пользователей
              </Link>
            </>
          )}

          <Link to="/experimental" onClick={() => setMenuOpen(false)}>
            Экспериментальные функции
          </Link>
        </nav>

        <div className="side-menu-footer">
          <button
            type="button"
            className="side-menu-logout"
            onClick={onLogout}
          >
            Выйти
          </button>
        </div>
      </aside>

      <div className="app">
        <header className="app-header">
          <div className="app-header-left">
            <button
              ref={menuTriggerRef}
              type="button"
              className="menu-trigger-btn"
              onClick={() => setMenuOpen(true)}
              aria-label="Открыть меню"
              aria-expanded={menuOpen}
              aria-controls="side-menu"
            >
              <div className="icon-circle">
                <svg width="24" height="18" viewBox="0 0 24 18" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <rect width="24" height="3" rx="1.5" fill="#7b5ecf"/>
                  <rect y="7.5" width="24" height="3" rx="1.5" fill="#7b5ecf"/>
                  <rect y="15" width="24" height="3" rx="1.5" fill="#7b5ecf"/>
                </svg>
              </div>
            </button>
          </div>

          <div className="app-header-center">
            {dateString.toUpperCase()} &nbsp; {timeString}
          </div>

          <div className="app-header-right">
            <NotificationsBell user={user} />
          </div>
        </header>

        <main className="app-main">
          <section className="card day-card">
            <div className="card-header-row">
              <h2>Расписание на день</h2>
              <Link
                to={`/day-plan?date=${selectedDay}`}
                className="day-open-link"
              >
                Открыть
              </Link>
            </div>

            <DayOverview selectedDay={selectedDay} />
          </section>

          <section className="card month-card">
            <div className="card-header-row">
              <h2>Расписание на месяц</h2>
            </div>
            <MonthCalendar
              selectedDate={selectedDate}
              onDateChange={(date) => setSelectedDay(formatLocalDate(date))}
            />
          </section>

          <section className="card week-card">
            <div className="card-header-row">
              <h2>Расписание на неделю</h2>
              <Link
                to={`/week-plan?date=${selectedDay}`}
                className="day-open-link"
              >
                Открыть
              </Link>
            </div>

            <WeekPlan selectedDate={selectedDate} />
          </section>

          <section className="card targets-card">
            <div className="card-header-row">
              <h2>Цели</h2>
              <Link to="/goals" className="day-open-link">
                Открыть
              </Link>
            </div>
            <Targets />
          </section>
        </main>
      </div>
    </div>
  );
};

function ProtectedRoute({ isAuthenticated, children }) {
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return children;
}

function DeveloperRoute({ isAuthenticated, user, children }) {
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (user?.role !== "developer") {
    return <Navigate to="/" replace />;
  }

  return children;
}

function OAuthProtectedRoute({ isAuthenticated, children }) {
  const location = useLocation();
  if (!isAuthenticated) {
    const returnTo = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?return_to=${encodeURIComponent(returnTo)}`} replace />;
  }
  return children;
}

const App = () => {
  const [authChecked, setAuthChecked] = React.useState(false);
  const [authFailed, setAuthFailed] = React.useState(false);
  const [isAuthenticated, setIsAuthenticated] = React.useState(false);
  const [user, setUser] = React.useState(null);
  const loggingOutRef = React.useRef(false);

  React.useEffect(() => {
    if (import.meta.env.DEV) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#e67e22"/><text x="16" y="23" font-size="20" font-weight="bold" text-anchor="middle" fill="white">D</text></svg>`;
      const link = document.querySelector("link[rel~='icon']");
      if (link) link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      document.title = "[DEV] " + document.title;
    }
  }, []);

  const checkAuth = React.useCallback(() => {
    const token = getToken();

    if (!token) {
      setIsAuthenticated(false);
      setUser(null);
      setAuthChecked(true);
      return;
    }

    setAuthFailed(false);
    fetchMe(token)
      .then((userData) => {
        setIsAuthenticated(true);
        setUser(userData);
        setAuthChecked(true);
      })
      .catch((error) => {
        // Only a 401 means the session is over. An outage must not log the user out.
        if (error.status !== 401) {
          setAuthFailed(true);
          return;
        }
        removeToken();
        applyTheme("light");
        setIsAuthenticated(false);
        setUser(null);
        setAuthChecked(true);
      });
  }, []);

  React.useLayoutEffect(() => {
    // Apply whatever was last seen so the first paint isn't a flash of the wrong theme.
    // Public pages are always light.
    applyTheme(getToken() ? localStorage.getItem("theme") : "light");
  }, []);

  React.useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  React.useEffect(() => {
    if (!user) return;
    const theme = user.theme || "light";
    localStorage.setItem("theme", theme);
    applyTheme(theme);
  }, [user]);

  async function handleLogout() {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;

    // Awaited before the redirect: a navigation would abort the requests.
    await revokeCurrentSession();
    removeToken();
    localStorage.setItem("theme", "light");
    applyTheme("light");
    setIsAuthenticated(false);
    setUser(null);
    window.location.href = "/";
  }

  if (authFailed) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h2>Загрузка...</h2>
          <div className="auth-form">
            <div className="auth-error" role="alert">
              Не удалось связаться с сервером
            </div>
            <button type="button" className="primary-btn" onClick={checkAuth}>
              Повторить
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!authChecked) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h2>Загрузка...</h2>
          <div className="auth-footer">Проверяем авторизацию</div>
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={
            isAuthenticated ? <Navigate to="/" replace /> : <LoginPage />
          }
        />

        <Route path="/documents/:document" element={<LegalDocumentPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />

        <Route
          path="/register"
          element={
            isAuthenticated ? <Navigate to="/" replace /> : <RegisterPage />
          }
        />

        <Route
          path="/"
          element={
            isAuthenticated ? (
              <Home user={user} onLogout={handleLogout} />
            ) : (
              <LandingPage />
            )
          }
        />

        <Route
          path="/goals"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <GoalsPage />
            </ProtectedRoute>
          }
        />

        <Route
          path="/statistics"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <StatisticsPage user={user} />
            </ProtectedRoute>
          }
        />

        <Route
          path="/account"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <AccountPage user={user} onUserUpdate={setUser} />
            </ProtectedRoute>
          }
        />

        <Route
          path="/experimental"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <ExperimentalFeaturesPage user={user} onUserUpdate={setUser} />
            </ProtectedRoute>
          }
        />

        <Route
          path="/oauth/consent"
          element={
            <OAuthProtectedRoute isAuthenticated={isAuthenticated}>
              <OAuthConsentPage />
            </OAuthProtectedRoute>
          }
        />

        <Route
          path="/notifications/send"
          element={
            <DeveloperRoute
              isAuthenticated={isAuthenticated}
              user={user}
            >
              <NotificationSendPage />
            </DeveloperRoute>
          }
        />

        <Route
          path="/about"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <AboutPage />
            </ProtectedRoute>
          }
        />

        <Route
          path="/feedback"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <FeedbackPage user={user} />
            </ProtectedRoute>
          }
        />

        <Route
          path="/feedback-inbox"
          element={
            <DeveloperRoute
              isAuthenticated={isAuthenticated}
              user={user}
            >
              <FeedbackInboxPage />
            </DeveloperRoute>
          }
        />

        <Route
          path="/day-plan"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <DayPlannerPage user={user} />
            </ProtectedRoute>
          }
        />

        <Route
          path="/week-plan"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <WeekPlannerPage />
            </ProtectedRoute>
          }
        />

        <Route
          path="/inbox"
          element={
            <ProtectedRoute isAuthenticated={isAuthenticated}>
              <InboxPage />
            </ProtectedRoute>
          }
        />
      </Routes>
    </BrowserRouter>
  );
};

export default App;
