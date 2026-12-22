const LESSON_TYPE_LABELS = {
  lecture: "Лекция",
  practice: "Практика",
  lab: "Лабораторная",
  other: "Занятие",
};

export function LessonTypeBadge({ type }) {
  if (!type) return null;
  return (
    <span className={`day-lesson-type day-lesson-type--${type}`}>
      {LESSON_TYPE_LABELS[type] || LESSON_TYPE_LABELS.other}
    </span>
  );
}

export function BellIcon({ size = 16, strokeWidth = 2, className }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

export function ReminderBadge({ task }) {
  if (task.remind_lead_min == null || task.status === 1) return null;
  return (
    <span
      className="day-task-remind-ind"
      title={`Напоминание за ${task.remind_lead_min} мин до начала`}
    >
      <BellIcon size={11} strokeWidth={2.2} />
    </span>
  );
}
