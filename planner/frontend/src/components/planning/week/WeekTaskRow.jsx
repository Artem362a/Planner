import { CategoryIcon } from "../../icons";
import { WeekDayBox } from "./WeekGrid";
import WeekTaskBar from "./WeekTaskBar";
import { hexToRgba } from "../../../utils/colors";
import { isWeekTaskDone } from "./weekTasks";

/**
 * Строка задачи. onOpen(event, barDays) — клик по полоске с днями { start, end }
 * или по названию (null); кнопки правки и перестановка строк есть только в режиме
 * редактирования. preview — задача, какой она станет, если полоску отпустить здесь.
 */
export default function WeekTaskRow({
  task,
  preview,
  moving,
  weekDays,
  today,
  category,
  overdue,
  isEditMode,
  isDragging,
  onPress,
  onOpen,
  onEdit,
  onDelete,
  onDragStart,
  onDragOver,
  onDragEnd,
}) {
  const color = category?.color || "#dcdcff";
  const done = isWeekTaskDone(task, weekDays);

  // Правая кнопка — правка в любом режиме. Долгое касание открывает её при отпускании.
  function openMenu(event) {
    event.preventDefault();
    if (event.nativeEvent.pointerType !== "touch") onEdit();
  }

  return (
    <div
      className={
        "week-grid-row-wrap" +
        (isEditMode ? " is-edit" : "") +
        (isDragging ? " is-dragging" : "")
      }
      draggable={isEditMode}
      onPointerDown={onPress}
      onContextMenu={openMenu}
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

          <button type="button" className="week-row-title" onClick={(event) => onOpen(event, null)}>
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
            task={preview ?? task}
            moving={moving}
            weekDays={weekDays}
            color={color}
            overdue={overdue}
            onBarClick={onOpen}
          />
        </div>
      </div>
    </div>
  );
}
