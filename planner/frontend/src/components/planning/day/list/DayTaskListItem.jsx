import { formatPlanTime } from "../../../../utils/time";
import { DisclosureIcon, PlusIcon } from "../../../icons";
import { VolumeLogControl } from "../../VolumeProgress";
import { minutesToDurationString } from "../planTimes";
import { remindModeClass } from "../remindModeClass";
import { LessonTypeBadge, ReminderBadge } from "../taskBadges";
import { hexToRgba } from "../../../../utils/colors";
import { NO_CATEGORY_COLOR } from "../taskColors";
import InlineSubtasks from "./InlineSubtasks";
import TemplatePlacement from "./TemplatePlacement";

const INSERT_LABELS = {
  top: "Добавить задачу перед этой",
  bottom: "Добавить задачу после этой",
};

function InsertButton({ side, onHover, onClick }) {
  return (
    <button
      type="button"
      className={`day-hover-insert day-hover-insert--${side}`}
      onMouseEnter={onHover}
      onClick={onClick}
      aria-label={INSERT_LABELS[side]}
    >
      <PlusIcon width={16} height={16} />
    </button>
  );
}

export default function DayTaskListItem({
  task,
  index,
  itemRef,
  category,
  isExpanded,
  onToggleExpanded,
  remindMode,
  isTemplateMode,
  canInsert,
  onInsertBefore,
  onInsertAfter,
  onSelect,
  onEdit,
  onPlacementChange,
  selection,
  hover,
  drag,
  actions,
}) {
  const isDone = task.status === 1;
  const isReminding = remindMode && !isTemplateMode;
  const isHovered = hover.taskId === task.id;
  const isSelected = selection.has(task.id);
  const isInDraggedGroup = drag.draggedTaskIds.includes(task.id);
  const categoryTitle = category?.title || task.category;

  const renderInsertButton = (side, onClick) =>
    canInsert && isHovered && hover.side === side && (
      <InsertButton side={side} onHover={() => hover.show(task.id, side)} onClick={onClick} />
    );

  return (
    <li className="day-task-hover-wrap">
      {renderInsertButton("top", onInsertBefore)}

      <div
        ref={itemRef}
        className={
          "day-task-item" +
          (isDone ? " done" : "") +
          (task.has_time_conflict ? " day-task-item--conflict" : "") +
          (isHovered ? " day-task-item--hovered" : "") +
          (isSelected ? " day-task-item--selected" : "") +
          (isInDraggedGroup ? " day-task-item--group-dragging" : "") +
          (index === drag.dragIndex ? " day-task-item--dragging" : "") +
          remindModeClass(task, isReminding)
        }
        onClick={() => {
          if (isReminding) actions.toggleReminder(task);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onSelect();
        }}
        aria-selected={isSelected}
        title={isSelected ? "Выбрано для групповой операции" : "Правый клик — выбрать задачу"}
        style={{ "--task-list-tint": hexToRgba(category?.color, isDone ? 0.08 : 0.15) }}
        data-task-index={index}
        data-task-id={task.id}
        onDragOver={(e) => drag.onDragOver(e, task.id)}
        onDragEnd={drag.onDragEnd}
        onMouseMove={(e) => {
          if (!drag.isDragging()) hover.followPointer(e, task.id);
        }}
        onMouseLeave={hover.handleLeave}
      >
        <div
          className="day-task-drag-handle"
          draggable
          onDragStart={(e) => drag.onDragStart(e, task.id)}
          onMouseEnter={hover.hide}
          onTouchStart={(e) => drag.onTouchStart(e, task.id)}
          onTouchMove={drag.onTouchMove}
          onTouchEnd={drag.onTouchEnd}
          onTouchCancel={drag.onTouchCancel}
        >
          ⋮⋮
        </div>

        <label className="day-task-checkbox">
          <input
            type="checkbox"
            checked={selection.isActive ? isSelected : isDone}
            aria-label={`${selection.isActive ? "Выбрать" : "Выполнить"} задачу: ${task.title}`}
            onChange={() => (selection.isActive ? selection.toggle(task.id) : actions.toggleStatus(task))}
          />
          <span />
        </label>

        <div className="day-task-content">
          <div className="day-task-title">
            {task.title}
            <LessonTypeBadge type={task.schedule_lesson_type} />
          </div>

          <div className="day-task-meta">
            {task.has_time_conflict && (
              <span
                className="day-task-conflict-tag"
                title="Время задачи пересекается с предыдущей. Сдвиньте начало или измените время вручную."
              >
                ⚠ наложение
              </span>
            )}

            {task.duration_min != null && (
              <span>{minutesToDurationString(task.duration_min)}</span>
            )}

            {task.priority && <span>{task.priority === "high" ? "Важная" : "Обычная"}</span>}

            {task.category && (
              <span className="day-task-category" title={categoryTitle}>
                #{categoryTitle}
              </span>
            )}

            {!isTemplateMode && task.volume && (
              <VolumeLogControl
                volume={task.volume}
                onSave={(done) => actions.saveVolume(task, done)}
              />
            )}

            {isTemplateMode && !task.start_time && (
              <TemplatePlacement task={task} onChange={onPlacementChange} />
            )}

            {task.subtasks?.length > 0 && (
              <button
                type="button"
                className="subtasks-count-btn"
                aria-expanded={isExpanded}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleExpanded();
                }}
              >
                {task.subtasks.length} подзадач
                <DisclosureIcon open={isExpanded} size={11} />
              </button>
            )}
          </div>

          {isExpanded && <InlineSubtasks task={task} actions={actions} />}
        </div>

        <ReminderBadge task={task} />

        <div className={`day-task-time${task.start_time ? " day-task-time--fixed" : ""}`}>
          {formatPlanTime(task.computed_start_time)}
          {task.duration_min ? `–${formatPlanTime(task.computed_end_time)}` : null}
        </div>

        <div
          className="day-task-color"
          style={{ backgroundColor: category?.color || NO_CATEGORY_COLOR }}
        />

        <div className="day-task-actions">
          <button
            type="button"
            className="day-task-delete"
            aria-label={`Удалить задачу ${task.title}`}
            onClick={() => actions.removeTask(task)}
          >
            ×
          </button>

          <button
            type="button"
            className="day-task-edit"
            aria-label={`Редактировать задачу ${task.title}`}
            onClick={onEdit}
          >
            ✎
          </button>
        </div>
      </div>

      {renderInsertButton("bottom", onInsertAfter)}
    </li>
  );
}
