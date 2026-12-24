import DayTaskListItem from "./DayTaskListItem";

export default function DayTaskList({
  plannedTasks,
  tasksLoaded,
  notices,
  categories,
  expandedTaskId,
  onToggleExpanded,
  setItemRef,
  remindMode,
  isTemplateMode,
  onSelect,
  onPlacementChange,
  editor,
  selection,
  hover,
  drag,
  actions,
}) {
  return (
    <div className="day-list-pane">
      {selection.isActive && (
        <div className="day-list-selection-actions">
          <span>Выбрано: {selection.selectedIds.length}</span>
          <button
            type="button"
            className="secondary-btn"
            onClick={() => selection.select(plannedTasks.map((task) => task.id))}
          >
            Выбрать всё
          </button>
          <button
            type="button"
            className="day-selection-clear"
            onClick={selection.clear}
          >
            Снять выделение
          </button>
        </div>
      )}
      <ul className={"day-tasks-list" + (drag.dragIndex !== null ? " day-tasks-list--dragging" : "")}>
        {/* Здесь, а не над списком: там уведомление закрыла бы панель выделения. */}
        {notices && <li>{notices}</li>}
        {plannedTasks.map((task, index) => (
          <DayTaskListItem
            key={task.id}
            task={task}
            index={index}
            itemRef={setItemRef(task.id)}
            category={categories[task.category]}
            isExpanded={expandedTaskId === task.id}
            onToggleExpanded={() => onToggleExpanded(task.id)}
            remindMode={remindMode}
            isTemplateMode={isTemplateMode}
            canInsert={!editor.isOpen}
            onInsertBefore={() => editor.openCreate(task.id)}
            onInsertAfter={() => editor.openCreate(plannedTasks[index + 1]?.id ?? null)}
            onSelect={() => onSelect(task.id)}
            onEdit={() => editor.openEdit(task)}
            onPlacementChange={(placement) => onPlacementChange(task.id, placement)}
            selection={selection}
            hover={hover}
            drag={drag}
            actions={actions}
          />
        ))}

        {tasksLoaded && plannedTasks.length === 0 && (
          <li className="day-task-empty">Пока нет задач на этот день</li>
        )}
      </ul>
    </div>
  );
}
