import ModalDialog from "../../ModalDialog";

/** Подзадачи задачи, открытые со значка на таймлайне. */
export default function SubtasksModal({ task, notice, onToggle, onClose }) {
  return (
    <div className="task-modal-backdrop" onClick={onClose}>
      <ModalDialog aria-labelledby="day-subtasks-title" className="task-modal task-modal--subtasks" onClick={(e) => e.stopPropagation()}>
        <h3 id="day-subtasks-title">{task.title}</h3>
        {notice}
        <ul className="subtasks-list">
          {task.subtasks.map((s) => (
            <li key={s.id} className="subtask-item">
              <label>
                <input
                  type="checkbox"
                  checked={!!s.done}
                  onChange={() => onToggle(task, s)}
                />
                <span style={s.done ? { textDecoration: "line-through", color: "#aaa" } : {}}>
                  {s.title}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="secondary-btn"
          style={{ marginTop: 12 }}
          onClick={onClose}
        >
          Закрыть
        </button>
      </ModalDialog>
    </div>
  );
}
