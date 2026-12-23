/** Раскрытые подзадачи строки списка с полем для новой. */
export default function InlineSubtasks({ task, actions }) {
  return (
    <div
      className="subtasks-inline-block"
      onClick={(e) => e.stopPropagation()}
    >
      {task.subtasks?.length > 0 && (
        <ul className="subtasks-list">
          {task.subtasks.map((s) => (
            <li key={s.id} className="subtask-item">
              <label>
                <input
                  type="checkbox"
                  checked={!!s.done}
                  onChange={() => actions.toggleSubtask(task, s)}
                />
                <span>{s.title}</span>
              </label>

              <button
                type="button"
                className="subtask-remove-btn"
                aria-label={`Удалить подзадачу ${s.title}`}
                onClick={() => actions.removeSubtask(task, s)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="subtask-inline-add-row">
        <input
          type="text"
          placeholder="Новая подзадача"
          value={actions.subtaskDrafts[task.id] || ""}
          onChange={(e) => actions.setSubtaskDraft(task, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              actions.addSubtask(task);
            }
          }}
        />

        <button
          type="button"
          aria-label="Добавить подзадачу"
          onClick={() => actions.addSubtask(task)}
        >
          +
        </button>
      </div>
    </div>
  );
}
