import { formatPlanTime } from "../../../../utils/time";
import { CategoryIcon } from "../../../icons";
import { VolumeLogControl } from "../../VolumeProgress";
import { remindModeClass } from "../remindModeClass";
import { LessonTypeBadge, ReminderBadge } from "../taskBadges";
import { hexToRgba } from "../../../../utils/colors";
import { DONE_COLOR, NO_CATEGORY_COLOR, getBlockSurface } from "../taskColors";

const COMPACT_TASK_MINUTES = 30;

/** Блок таймлайна с задачей; before и after — строки прикреплённых к ней мелких задач. */
export default function TimelineTask({
  task,
  top,
  height,
  before,
  after,
  category,
  remindMode,
  isTemplateMode,
  actions,
  onOpenSubtasks,
  onEdit,
}) {
  const isDone = task.status === 1;
  const color = isDone ? DONE_COLOR : category?.color || NO_CATEGORY_COLOR;
  const hasAttached = before.length + after.length > 0;
  const isCompact = !hasAttached && (task.duration_min || 0) <= COMPACT_TASK_MINUTES;

  return (
    <article
      className={
        "day-timeline-task" +
        (isDone ? " day-timeline-task--done" : "") +
        (task.has_time_conflict ? " day-timeline-task--conflict" : "") +
        (hasAttached ? " day-timeline-task--with-attached" : "") +
        (isCompact ? " day-timeline-task--compact" : "") +
        remindModeClass(task, remindMode)
      }
      style={{
        top: `${Math.max(0, top)}px`,
        height: `${height}px`,
        ...getBlockSurface(
          color,
          isDone
            ? { darkPercent: 4, lightFrom: 0.14, lightTo: 0.07 }
            : { darkPercent: 6, lightFrom: 0.2, lightTo: 0.1 }
        ),
        borderLeftColor: color,
        cursor: "pointer",
      }}
      onClick={() => (remindMode ? actions.toggleReminder(task) : actions.toggleStatus(task))}
    >
      <div
        className="day-timeline-icon"
        style={{ color, backgroundColor: hexToRgba(color, 0.14) }}
      >
        <CategoryIcon name={category?.icon || "tag"} />
      </div>

      <div className="day-timeline-task-content">
        {before}

        <div className="day-timeline-title">
          {task.has_time_conflict && (
            <span
              className="day-timeline-conflict-mark"
              title="Время задачи пересекается с предыдущей. Сдвиньте начало или измените время вручную."
            >
              ⚠
            </span>
          )}
          {task.title}
          <LessonTypeBadge type={task.schedule_lesson_type} />
        </div>
        <div className="day-timeline-time-row">
          <span className="day-timeline-time">
            {formatPlanTime(task.computed_start_time)}
            {task.duration_min ? ` – ${formatPlanTime(task.computed_end_time)}` : ""}
          </span>
          <ReminderBadge task={task} />
          {!isTemplateMode && task.volume && (
            <VolumeLogControl
              volume={task.volume}
              onSave={(done) => actions.saveVolume(task, done)}
            />
          )}
          {task.subtasks?.length > 0 && (
            <button
              type="button"
              className="day-timeline-subtask-badge"
              title="Подзадачи"
              onClick={(e) => {
                e.stopPropagation();
                onOpenSubtasks(task);
              }}
            >
              {task.subtasks.filter((s) => s.done).length}/{task.subtasks.length}
            </button>
          )}
        </div>

        {after}
      </div>

      <button
        type="button"
        className="day-timeline-menu"
        aria-label={`Редактировать задачу ${task.title}`}
        onClick={(e) => {
          e.stopPropagation();
          onEdit(task);
        }}
      >
        ✎
      </button>
    </article>
  );
}
