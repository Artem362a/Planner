import { CategoryIcon } from "../../icons";
import { WeekDayBox } from "./WeekGrid";
import WeekTaskBar from "./WeekTaskBar";
import { hexToRgba } from "../../../utils/colors";
import { isWeekTaskDone } from "./weekTasks";

/**
 * Строка задачи. onOpen(event, fromBar) — клик по названию или полоске;
 * кнопки правки и перетаскивание есть только в режиме редактирования.
 */
export default function WeekTaskRow({
  task,
  weekDays,
  today,
  category,
  overdue,
  isEditMode,
  isDragging,
  onOpen,
  onEdit,
  onDelete,
  onDragStart,
  onDragOver,
  onDragEnd,
}) {
  const color = category?.color || "#dcdcff";
  const done = isWeekTaskDone(task, weekDays);

  return (
    <div
      className={
        "week-grid-row-wrap" +
        (isEditMode ? " is-edit" : "") +
        (isDragging ? " is-dragging" : "")
      }
      draggable={isEditMode}
      onDragStart={isEditMode ? onDragStart : undefined}
      onDragOver={isEditMode ? onDragOver : undefined}
      onDragEnd={isEditMode ? onDragEnd : undefined}
    >
      <div
        className={
          "week-grid-row" +
          (done ? " week-grid-row--done" : "") +
          (overdue ? " week-grid-row--overdue" : "")
        }
      >
        <div
          className={
            "week-grid-cell week-grid-cell--task-name" +
            (task.important ? " week-grid-cell--task-name-important" : "") +
            (done ? " week-grid-cell--task-name-done" : "") +
            (overdue ? " week-grid-cell--task-name-overdue" : "")
          }
        >
          {isEditMode && (
            <span className="week-row-drag" aria-hidden="true">⋮⋮</span>
          )}

          <span
            className="week-task-category-icon"
            style={{ color, backgroundColor: hexToRgba(color, 0.14) }}
          >
            <CategoryIcon name={category?.icon || "tag"} />
          </span>

          <button type="button" className="week-row-title" onClick={(event) => onOpen(event, false)}>
            <span className="week-task-name-text">
              {done ? "✓ " : ""}
              {task.name}
            </span>
          </button>

          {isEditMode && (
            <span className="week-row-actions">
              <button
                type="button"
                className="week-row-action"
                aria-label={`Изменить «${task.name}»`}
                onClick={onEdit}
              >
                ✎
              </button>
              <button
                type="button"
                className="week-row-action week-row-action--danger"
                aria-label={`Удалить «${task.name}»`}
                onClick={() => {
                  if (window.confirm(`Удалить задачу «${task.name}»?`)) onDelete();
                }}
              >
                ×
              </button>
            </span>
          )}
        </div>

        <div className="week-grid-days-track">
          {weekDays.map(({ str }) => (
            <WeekDayBox key={str} isToday={str === today} />
          ))}

          <WeekTaskBar
            task={task}
            weekDays={weekDays}
            color={color}
            overdue={overdue}
            onClick={(event) => onOpen(event, true)}
          />
        </div>
      </div>
    </div>
  );
}
