import { formatPlanTime } from "../../../../utils/time";
import { CategoryIcon, DisclosureIcon } from "../../../icons";
import { hexToRgba } from "../../../../utils/colors";
import { DONE_COLOR, getBlockSurface } from "../taskColors";
import SmallTaskRow from "./SmallTaskRow";

/** Отдельный блок таймлайна из мелких задач, идущих подряд. */
export function SmallTaskGroup({ group, isExpanded, onToggle, categories, rowProps }) {
  const isDone = group.tasks.every((task) => task.status === 1);
  const color = isDone ? DONE_COLOR : categories[group.tasks[0].category]?.color || "#A6A2D8";

  return (
    <article
      className={
        "day-timeline-task day-timeline-task--small-group" +
        (isExpanded ? " day-timeline-task--expanded" : "") +
        (isDone ? " day-timeline-task--done" : "")
      }
      style={{
        top: `${Math.max(0, group.top)}px`,
        height: `${group.height}px`,
        ...getBlockSurface(color, { darkPercent: 6, lightFrom: 0.18, lightTo: 0.08 }),
        borderLeftColor: color,
      }}
    >
      <div
        className="day-timeline-icon"
        style={{ color, backgroundColor: hexToRgba(color, 0.14) }}
      >
        <CategoryIcon name="checklist" />
      </div>

      <button
        type="button"
        className="day-timeline-group-toggle"
        onClick={onToggle}
        aria-label="Показать короткие задачи"
        aria-expanded={isExpanded}
      >
        <DisclosureIcon open={isExpanded} />
      </button>

      <div className="day-timeline-task-content">
        <div className="day-timeline-title">
          Небольшие задачи
        </div>
        <div className="day-timeline-time">
          {group.tasks.length} задачи · {formatPlanTime(group.startTime)} – {formatPlanTime(group.endTime)}
        </div>
      </div>

      <div className="day-timeline-group-list" inert={!isExpanded}>
        {group.tasks.map((task) => <SmallTaskRow key={task.id} task={task} {...rowProps} />)}
      </div>
    </article>
  );
}

/** Пара мелких задач внутри блока соседней большой задачи. */
export function AttachedTaskGroup({ group, isExpanded, onToggle, rowProps }) {
  return (
    <div className="day-timeline-attached-wrap">
      <button
        type="button"
        className="day-timeline-attached-task day-timeline-attached-task--button"
        aria-expanded={isExpanded}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        <span>{group.title}</span>
        <em>
          {formatPlanTime(group.computed_start_time)} – {formatPlanTime(group.computed_end_time)}
        </em>
        <strong><DisclosureIcon open={isExpanded} /></strong>
      </button>

      {isExpanded && (
        <div className="day-timeline-attached-list">
          {group.tasks.map((task) => <SmallTaskRow key={task.id} task={task} {...rowProps} />)}
        </div>
      )}
    </div>
  );
}
