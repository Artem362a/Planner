import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import DayPlanFull from "../../components/planning/day/DayPlanFull";
import OverdueModal from "../../components/planning/day/OverdueModal";
import { fetchOverdueTasks } from "../../api/tasks";
import { formatPlanDate } from "../../utils/dates";
import { PlusIcon, ChevronIcon } from "../../components/icons";

function parseLocalDate(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(date, days) {
  const nextDate = new Date(date);
  nextDate.setDate(nextDate.getDate() + days);
  return nextDate;
}

function DayPlannerPage({ user }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [overdueCount, setOverdueCount] = useState(0);
  const [showOverdueModal, setShowOverdueModal] = useState(false);
  // Активный шаблон, когда DayPlanFull в режиме редактирования шаблона.
  const [templateMode, setTemplateMode] = useState(null);

  const selectedDay = searchParams.get("date") || formatLocalDate(new Date());
  const selectedDate = parseLocalDate(selectedDay);
  const previousDay = formatLocalDate(addDays(selectedDate, -1));
  const nextDay = formatLocalDate(addDays(selectedDate, 1));

  useEffect(() => {
    fetchOverdueTasks()
      .then((tasks) => {
        setOverdueCount(tasks.length);
      })
      .catch(() => {});
  }, []);

  // Кнопка «Незакрытые» в тулбаре дня открывает ту же модалку.
  useEffect(() => {
    const open = () => setShowOverdueModal(true);
    window.addEventListener("open-overdue-modal", open);
    return () => window.removeEventListener("open-overdue-modal", open);
  }, []);

  function changeDay(day) {
    setSearchParams({ date: day });
  }

  function handleOpenCreateTask() {
    window.dispatchEvent(new CustomEvent("open-day-create-task"));
  }

  function handleOverdueClose() {
    setShowOverdueModal(false);
    fetchOverdueTasks()
      .then((tasks) => {
        setOverdueCount(tasks.length);
      })
      .catch(() => {});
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

          <div className="app-header-center">
            <div className="day-header-nav" aria-label="Переключение дней">
              <button
                type="button"
                className="day-header-nav-btn day-header-nav-btn--prev"
                onClick={() => changeDay(previousDay)}
                disabled={!!templateMode}
                aria-label={`Предыдущий день, ${previousDay}`}
                title={`Предыдущий день: ${previousDay}`}
              >
                <ChevronIcon direction="left" size={16} />
              </button>

              <span className="day-header-title">
                {templateMode ? (
                  <>
                    <span className="day-header-title-prefix">
                      РЕДАКТИРОВАНИЕ ШАБЛОНА:{" "}
                    </span>
                    {templateMode.name}
                  </>
                ) : (
                  <>
                    <span className="day-header-title-prefix">
                      ПЛАН НА ДЕНЬ{" "}
                    </span>
                    {formatPlanDate(selectedDay, { year: "numeric" })}
                  </>
                )}
              </span>

              <button
                type="button"
                className="day-header-nav-btn day-header-nav-btn--next"
                onClick={() => changeDay(nextDay)}
                disabled={!!templateMode}
                aria-label={`Следующий день, ${nextDay}`}
                title={`Следующий день: ${nextDay}`}
              >
                <ChevronIcon direction="right" size={16} />
              </button>
            </div>
          </div>

          <div className="app-header-right">
            {overdueCount > 0 && (
              <button
                type="button"
                className="overdue-badge-btn"
                onClick={() => setShowOverdueModal(true)}
                title="Просроченные задачи"
              >
                <span className="overdue-badge-icon">⚠</span>
                <span className="overdue-badge-count">{overdueCount}</span>
              </button>
            )}
          </div>
        </header>

        <main className="day-page-main">
          <div className="day-page-layout">
            <div className="day-big-card">
              <DayPlanFull
                selectedDate={selectedDate}
                onTemplateModeChange={setTemplateMode}
                user={user}
              />
            </div>

            <div className="day-page-floating-actions">
              <button
                type="button"
                className="fab-add-task"
                onClick={handleOpenCreateTask}
                title="Добавить задачу"
                aria-label="Добавить задачу"
              >
                <PlusIcon />
              </button>
            </div>
          </div>
        </main>
      </div>

      {showOverdueModal && <OverdueModal onClose={handleOverdueClose} />}
    </div>
  );
}

export default DayPlannerPage;
