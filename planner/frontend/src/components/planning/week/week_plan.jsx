import React, { useEffect, useMemo, useState } from "react";
import { fetchImportantWeekTasks, fetchCategories } from "../../../api/tasks";
import ErrorNotice from "../day/ErrorNotice";
import { formatLocalDate, getMonday } from "../../../utils/dates";
import { categoriesArrayToMap } from "../../../utils/categories";
import { formatWeekLabel, getWeekDays, weekDayOffset } from "./weekDates";

function formatShortDate(dateStr) {
  const d = new Date(dateStr);
  return d.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
  });
}

function groupConsecutiveDays(days) {
  if (!Array.isArray(days) || days.length === 0) return [];

  const sorted = [...new Set(days)]
    .map(Number)
    .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 6)
    .sort((a, b) => a - b);

  if (sorted.length === 0) return [];

  const groups = [];
  let start = sorted[0];
  let end = sorted[0];

  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i];

    if (current === end + 1) {
      end = current;
    } else {
      groups.push({ start, end });
      start = current;
      end = current;
    }
  }

  groups.push({ start, end });
  return groups;
}

const FALLBACK_COLOR = "#BBBBBB";

const WeekPlan = ({ selectedDate }) => {
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [categories, setCategories] = useState({});

  const weekStart = useMemo(
    () => getMonday(selectedDate || new Date()),
    [selectedDate]
  );

  const weekLabel = useMemo(() => formatWeekLabel(weekStart), [weekStart]);

  const days = useMemo(() => {
    return getWeekDays(weekStart).map(({ date, str }) => ({
      key: str,
      shortName: date
        .toLocaleDateString("ru-RU", { weekday: "short" })
        .toUpperCase(),
    }));
  }, [weekStart]);

  useEffect(() => {
    fetchCategories()
      .then((items) => {
        setCategories(categoriesArrayToMap(items || []));
      })
      .catch((e) => {
        console.error("Failed to load categories:", e);
        setCategories({});
      });
  }, []);

  useEffect(() => {
    let active = true;

    async function loadImportant() {
      setLoading(true);
      setLoadFailed(false);
      try {
        const data = await fetchImportantWeekTasks(formatLocalDate(weekStart), {
          fallbackToPending: true,
        });
        if (active) setTasks(Array.isArray(data) ? data : []);
      } catch (e) {
        console.error("Failed to load important week tasks:", e);
        if (active) {
          setTasks([]);
          setLoadFailed(true);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadImportant();
    return () => { active = false; };
  }, [weekStart, loadAttempt]);

  return (
    <div className="week-content">
      <div className="week-mini-header">
        <div className="week-mini-label">{weekLabel}</div>
      </div>

      <div className="week-mini-grid-header">
        {days.map((day) => (
          <div key={day.key} className="week-mini-day">
            {day.shortName}
          </div>
        ))}
      </div>

      <div className="week-mini-scroll">
        <div className="week-mini-grid-body">
          {loading && <div className="week-empty-text">Загрузка...</div>}

          {!loading && loadFailed && (
            <ErrorNotice
              message="Не удалось загрузить задачи недели."
              onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
            />
          )}

          {!loading && !loadFailed && tasks.length === 0 && (
            <div className="week-empty-text">
              Нет невыполненных задач на этой неделе
            </div>
          )}

          {!loading &&
            tasks.map((task) => {
              const color = categories[task.category]?.color || FALLBACK_COLOR;
              const isRecurring = task.task_type === "recurring";
              const recurringGroups = isRecurring
                ? groupConsecutiveDays(task.repeat_days || [])
                : [];

              const start = weekDayOffset(task.start_date, weekStart);
              const end = weekDayOffset(task.end_date, weekStart);
              const span = Math.max(1, end - start + 1);

              return (
                <div key={task.id} className="week-mini-task-card">
                  <div className="week-mini-task-top">
                    <div className="week-mini-task-left">
                      <span
                        className="week-mini-task-dot"
                        style={{ backgroundColor: color }}
                      />
                      <div className="week-mini-task-title" title={task.name}>
                        {task.name}
                      </div>
                    </div>

                    <div className="week-mini-task-dates">
                      {isRecurring
                        ? "Повтор"
                        : task.start_date === task.end_date
                        ? formatShortDate(task.start_date)
                        : `${formatShortDate(task.start_date)} – ${formatShortDate(
                            task.end_date
                          )}`}
                    </div>
                  </div>

                  <div className="week-mini-track">
                    {Array.from({ length: 6 }).map((_, lineIndex) => (
                      <div
                        key={lineIndex}
                        className="week-mini-separator"
                        style={{
                          left: `${((lineIndex + 1) * 100) / 7}%`,
                        }}
                      />
                    ))}

                    {isRecurring
                      ? recurringGroups.map((group, groupIndex) => {
                          const groupSpan = group.end - group.start + 1;

                          return (
                            <div
                              key={`${task.id}-repeat-${groupIndex}`}
                              className="week-mini-bar"
                              style={{
                                left: `calc(${group.start} * (100% / 7) + 4px)`,
                                width: `calc(${groupSpan} * (100% / 7) - 8px)`,
                                backgroundColor: color,
                              }}
                            />
                          );
                        })
                      : (
                        <div
                          className="week-mini-bar"
                          style={{
                            left: `calc(${start} * (100% / 7) + 4px)`,
                            width: `calc(${span} * (100% / 7) - 8px)`,
                            backgroundColor: color,
                          }}
                        />
                      )}
                  </div>
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
};

export default WeekPlan;
