import ModalDialog from "../../../ModalDialog";
import TemplatePreview from "../../TemplatePreview";

/** list — раздел list из useDayTemplates. */
export default function TemplateListModal({ list }) {
  return (
    <div
      className="task-modal-backdrop"
      onClick={list.close}
    >
      <ModalDialog aria-labelledby="day-templates-title" className="task-modal apply-template-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ui-modal-heading"><h3 id="day-templates-title" className="save-template-title">Шаблоны дня</h3>
          <button type="button" className="secondary-btn" onClick={list.close}>Закрыть</button></div>
        {list.error && (
          <p className="form-error-banner" role="alert">{list.error}</p>
        )}

        <ul className="templates-list">
          {list.templates.map((tpl) => (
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
                  disabled={list.isApplying}
                  onClick={() => list.apply(tpl)}
                >
                  Применить
                </button>

                <button
                  type="button"
                  className="template-edit-btn"
                  aria-label={`Редактировать шаблон ${tpl.name}`}
                  title="Редактировать шаблон (задачи, название, цвет, начало дня)"
                  onClick={() => list.edit(tpl)}
                >
                  ✎
                </button>

                <button
                  type="button"
                  className="template-delete-btn"
                  aria-label={`Удалить шаблон ${tpl.name}`}
                  onClick={() => list.remove(tpl)}
                >
                  ×
                </button>
              </div>
            </li>
          ))}
        </ul>

        {list.templates.length === 0 && (
          <div className="day-task-empty">
            Сохрани шаблон дня и используй его для похожих планов
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
