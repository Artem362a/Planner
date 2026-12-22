import { formatPlanTime } from "../../../../utils/time";
import { VolumeLogControl } from "../../VolumeProgress";
import { remindModeClass } from "../remindModeClass";
import { ReminderBadge } from "../taskBadges";

export default function SmallTaskRow({ task, remindMode, isTemplateMode, actions }) {
  const isDone = task.status === 1;

  return (
    <div
      className={
        "day-timeline-attached-task day-timeline-attached-task--checkable" +
        (isDone ? " is-done" : "") +
        remindModeClass(task, remindMode)
      }
      onClick={(e) => {
        if (remindMode && !isDone) {
          e.stopPropagation();
          actions.toggleReminder(task);
        }
      }}
    >
      <label
        className="day-timeline-small-check"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          type="checkbox"
          checked={isDone}
          aria-label={`Выполнить задачу: ${task.title}`}
          onChange={() => actions.toggleStatus(task)}
        />
        <span />
      </label>
      <span className="day-timeline-small-title">
        {task.title}
        <ReminderBadge task={task} />
      </span>
      {!isTemplateMode && task.volume && (
        <VolumeLogControl
          volume={task.volume}
          onSave={(done) => actions.saveVolume(task, done)}
        />
      )}
      <em>
        {formatPlanTime(task.computed_start_time)}
        {task.duration_min ? ` – ${formatPlanTime(task.computed_end_time)}` : ""}
      </em>
    </div>
  );
}
