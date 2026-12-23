import { hexToRgba } from "../../../utils/colors";
import {
  getRepeatDayVolumes,
  getRepeatSegments,
  getTaskProgress,
} from "./weekTaskBars";

const OVERDUE_COLOR = "#d46a6a";
const OVERDUE_BORDER_COLOR = "#b94d4d";

function barPosition(start, end) {
  return {
    left: `calc(${start} * (100% / 7) + 6px)`,
    width: `calc(${end - start + 1} * (100% / 7) - 12px)`,
  };
}

function SolidBar({ position, color, important, done, overdue, single, title, onClick }) {
  return (
    <div
      className={
        "week-grid-task-bar " +
        (single ? "week-grid-task-bar--single " : "") +
        (important ? "week-grid-task-bar--important" : "week-grid-task-bar--normal") +
        (done ? " week-grid-task-bar--done" : "") +
        (overdue ? " week-grid-task-bar--overdue" : "") +
        " is-clickable"
      }
      style={{ ...position, backgroundColor: color }}
      onClick={onClick}
      title={title}
    />
  );
}

function ProgressBar({ position, color, share, overdue, title, onClick }) {
  return (
    <div
      className={
        "week-grid-task-progress" +
        (overdue ? " week-grid-task-progress--overdue" : "") +
        " is-clickable"
      }
      style={position}
      onClick={onClick}
      title={title}
    >
      <div
        className="week-grid-task-progress-track"
        style={{
          backgroundColor: hexToRgba(overdue ? OVERDUE_COLOR : color, 0.22),
          borderColor: hexToRgba(overdue ? OVERDUE_BORDER_COLOR : color, 0.34),
        }}
      />
      {share > 0 && (
        <div
          className="week-grid-task-progress-fill"
          style={{ width: `${share * 100}%`, backgroundColor: overdue ? OVERDUE_COLOR : color }}
        />
      )}
    </div>
  );
}

function RangeBar({ task, weekDays, color, overdue, onClick }) {
  const startIndex = weekDays.findIndex(({ str }) => str === task.start_date);
  const endIndex = weekDays.findIndex(({ str }) => str === task.end_date);
  const position = barPosition(startIndex === -1 ? 0 : startIndex, endIndex === -1 ? 6 : endIndex);
  const done = Number(task.status) === 1;
  const progress = done ? null : getTaskProgress(task);

  if (progress) {
    return <ProgressBar {...progress} position={position} color={color} overdue={overdue} onClick={onClick} />;
  }
  return (
    <SolidBar
      position={position}
      color={color}
      important={task.important}
      done={done}
      overdue={overdue}
      title={done ? "Задача выполнена" : undefined}
      onClick={onClick}
    />
  );
}

function RepeatVolumeBars({ task, weekDays, color, onClick }) {
  const unit = task.volume_unit ? ` ${task.volume_unit}` : "";
  return getRepeatDayVolumes(task, weekDays).map(({ dayIndex, amount, share }) => (
    <ProgressBar
      key={dayIndex}
      position={barPosition(dayIndex, dayIndex)}
      color={color}
      share={share}
      title={`${amount}${unit} в этот день · за неделю ${task.volume_done || 0} из ${task.volume_value}`}
      onClick={onClick}
    />
  ));
}

function RepeatBars({ task, weekDays, color, onClick }) {
  return getRepeatSegments(task, weekDays).map(({ start, end, done }, index) => (
    <SolidBar
      key={index}
      position={barPosition(start, end)}
      color={color}
      important={task.important}
      done={done}
      single={start === end}
      title={done ? "Выполнено в этот день" : undefined}
      onClick={onClick}
    />
  ));
}

// Полоски задачи поверх семи клеток недели.
export default function WeekTaskBar({ overdue, ...props }) {
  if (props.task.task_type !== "recurring") return <RangeBar {...props} overdue={overdue} />;
  return props.task.volume_value ? <RepeatVolumeBars {...props} /> : <RepeatBars {...props} />;
}
