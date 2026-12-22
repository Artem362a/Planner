import ModalDialog from "../../ModalDialog";
import TemplatePreview from "../TemplatePreview";

export default function WeekTemplatesModal({ templates, errorNotice, isSaving, onApply, onEdit, onDelete, onClose }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <ModalDialog aria-labelledby="week-templates-title" className="modal apply-template-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ui-modal-heading"><h3 id="week-templates-title">Шаблоны недели</h3><button type="button" className="secondary-btn" onClick={onClose}>Закрыть</button></div>

        {errorNotice}

        <ul className="templates-list">
          {templates.map((tpl) => (
            <li key={tpl.id} className="template-item">
              <div className="template-info">
                <div className="template-title-row">
                  <span className="template-color-dot" style={{ backgroundColor: tpl.color }} />
                  <span className="template-name">{tpl.name}</span>
                </div>
                <TemplatePreview template={tpl} />
              </div>

              <div className="template-actions">
                <button
                  type="button"
                  className="primary-btn"
                  disabled={isSaving}
                  onClick={() => onApply(tpl.id)}
                >
                  Применить
                </button>

                <button
                  type="button"
                  className="template-edit-btn"
                  aria-label={`Редактировать шаблон ${tpl.name}`}
                  title="Редактировать шаблон в режиме плана"
                  onClick={() => onEdit(tpl)}
                >
                  ✎
                </button>

                <button
                  type="button"
                  className="template-delete-btn"
                  aria-label={`Удалить шаблон ${tpl.name}`}
                  onClick={() => onDelete(tpl)}
                >
                  ×
                </button>
              </div>
            </li>
          ))}
        </ul>

        {templates.length === 0 && !errorNotice && (
          <div className="day-task-empty">
            Сохрани шаблон недели и используй его для похожих планов
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
