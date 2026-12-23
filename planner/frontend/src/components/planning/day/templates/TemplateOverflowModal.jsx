import ModalDialog from "../../../ModalDialog";

/** overflow — раздел overflow из useDayTemplates. */
export default function TemplateOverflowModal({ overflow }) {
  return (
    <div
      className="task-modal-backdrop"
      onClick={overflow.cancel}
    >
      <ModalDialog aria-labelledby="day-overflow-title" className="task-modal" onClick={(e) => e.stopPropagation()}>
        <h3 id="day-overflow-title">Расписание выйдет за полночь</h3>
        <p className="conflict-modal-text">
          После применения шаблона{" "}
          <strong>«{overflow.template.name}»</strong> расписание
          закончится в <strong>{overflow.endTime}</strong> —
          это уже за границей выбранного дня. Всё равно применить?
        </p>
        <div className="task-modal-buttons">
          <button
            type="button"
            className="primary-btn"
            onClick={overflow.confirm}
          >
            Применить
          </button>
          <button
            type="button"
            className="secondary-btn"
            onClick={overflow.cancel}
          >
            Отмена
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
