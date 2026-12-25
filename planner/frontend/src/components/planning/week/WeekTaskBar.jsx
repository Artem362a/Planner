import { hexToRgba } from "../../../utils/colors";
import { canDrag, taskRange, visibleRange } from "./weekDrag";
import {
  getRepeatDayVolumes,
  getRepeatSegments,
  getTaskProgress,
} from "./weekTaskBars";
import { isRecurring } from "./weekTasks";

const OVERDUE_COLOR = "#d46a6a";
const OVERDUE_BORDER_COLOR = "#b94d4d";

function barPosition(start, end) {
  return {
    left: `calc(${start} * (100% / 7) + 6px)`,
    width: `calc(${end - start + 1} * (100% / 7) - 12px)`,
  };
}

// Ручки по краям — растянуть, стрелка — задача продолжается на соседней неделе.
function BarEdges({ cutLeft, cutRight, canResize }) {
  return (
    <>
      {cutLeft && <span className="week-bar-cut week-bar-cut--left" aria-hidden="true">‹</span>}
      {cutRight && <span className="week-bar-cut week-bar-cut--right" aria-hidden="true">›</span>}
      {canResize && !cutLeft && <span className="week-bar-handle week-bar-handle--left" data-grip="start" />}
      {canResize && !cutRight && <span className="week-bar-handle week-bar-handle--right" data-grip="end" />}
    </>
  );
}

function SolidBar({ position, color, important, done, overdue, single, moving, title, onClick, children }) {
  return (
    <div
      className={
        "week-grid-task-bar " +
        (single ? "week-grid-task-bar--single " : "") +
        (important ? "week-grid-task-bar--important" : "week-grid-task-bar--normal") +
        (done ? " week-grid-task-bar--done" : "") +
        (overdue ? " week-grid-task-bar--overdue" : "") +
        (moving ? " is-moving" : "") +
        " is-clickable"
      }
      style={{ ...position, backgroundColor: color }}
      data-grip="bar"
      onClick={onClick}
      title={title}
    >
      {children}
    </div>
  );
}

function ProgressBar({ position, color, share, overdue, moving, title, onClick, children }) {
  return (
    <div
      className={
        "week-grid-task-progress" +
        (overdue ? " week-grid-task-progress--overdue" : "") +
        (moving ? " is-moving" : "") +
        " is-clickable"
      }
      style={position}
      data-grip="bar"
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
      {children}
    </div>
  );
}

function RangeBar({ task, weekDays, color, overdue, moving, onBarClick }) {
  const weekStart = weekDays[0].date;
  const visible = visibleRange(taskRange(task, weekStart));
  // Задачу унесли на соседнюю неделю: цель показывает боковая колонка, а сама
  // полоска остаётся в DOM, пока её держат.
  const { start, end, cutLeft, cutRight } = visible || { start: 0, end: 0 };
  const position = { ...barPosition(start, end), visibility: visible ? undefined : "hidden" };
  const done = Number(task.status) === 1;
  const progress = done ? null : getTaskProgress(task);
  const shared = { position, color, overdue, moving, onClick: (event) => onBarClick(event, { start, end }) };
  const edges = (
    <BarEdges cutLeft={cutLeft} cutRight={cutRight} canResize={canDrag(task, "start", start, weekStart)} />
  );

  if (progress) return <ProgressBar {...progress} {...shared}>{edges}</ProgressBar>;
  return (
    <SolidBar
      {...shared}
      important={task.important}
      done={done}
      title={done ? "Задача выполнена" : undefined}
    >
      {edges}
    </SolidBar>
  );
}

const isMovingBar = (moving, start, end) => !!moving && moving.day >= start && moving.day <= end;

function RepeatVolumeBars({ task, weekDays, color, moving, onBarClick }) {
  const unit = task.volume_unit ? ` ${task.volume_unit}` : "";
  return getRepeatDayVolumes(task, weekDays).map(({ dayIndex, amount, share }) => (
    <ProgressBar
      key={dayIndex}
      position={barPosition(dayIndex, dayIndex)}
      color={color}
      share={share}
      moving={isMovingBar(moving, dayIndex, dayIndex)}
      title={`${amount}${unit} в этот день · за неделю ${task.volume_done || 0} из ${task.volume_value}`}
      onClick={(event) => onBarClick(event, { start: dayIndex, end: dayIndex })}
    >
      <BarEdges canResize={canDrag(task, "end", dayIndex, weekDays[0].date)} />
    </ProgressBar>
  ));
}

function RepeatBars({ task, weekDays, color, moving, onBarClick }) {
  const movedDay = moving?.isAlone ? moving.day : null;
  return getRepeatSegments(task, weekDays, movedDay).map(({ start, end, done }) => (
    <SolidBar
      key={start}
      position={barPosition(start, end)}
      color={color}
      important={task.important}
      done={done}
      single={start === end}
      moving={isMovingBar(moving, start, end)}
      title={done ? "Выполнено в этот день" : undefined}
      onClick={(event) => onBarClick(event, { start, end })}
    >
      <BarEdges canResize={canDrag(task, "end", end, weekDays[0].date)} />
    </SolidBar>
  ));
}

/**
 * Полоски задачи поверх семи клеток недели. onBarClick(event, { start, end }) —
 * клик и дни нажатой полоски. moving — что сейчас тянут, см. movingPart (null — ничего).
 */
export default function WeekTaskBar({ overdue, moving = null, ...props }) {
  if (!isRecurring(props.task)) {
    return <RangeBar {...props} overdue={overdue} moving={!!moving} />;
  }
  const Bars = props.task.volume_value ? RepeatVolumeBars : RepeatBars;
  return <Bars {...props} moving={moving} />;
}
