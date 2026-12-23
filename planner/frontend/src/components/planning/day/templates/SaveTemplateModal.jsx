import ModalDialog from "../../../ModalDialog";
import { TEMPLATE_COLORS } from "../../../../utils/colors";

/** save — раздел save из useDayTemplates. */
export default function SaveTemplateModal({ save }) {
  return (
    <div
      className="task-modal-backdrop"
      onClick={save.close}
    >
      <ModalDialog aria-labelledby="day-save-template-title" className="task-modal save-template-modal" onClick={(e) => e.stopPropagation()}>
        <h3 id="day-save-template-title" className="save-template-title">Сохранить шаблон</h3>

        <div className="save-template-field">
          <label className="save-template-label" htmlFor="day-template-name">Название</label>
          <input
            id="day-template-name"
            type="text"
            className="save-template-input"
            placeholder="Например, Учёба + спорт"
            value={save.name}
            onChange={(e) => save.setName(e.target.value)}
            autoFocus
          />
        </div>

        <div className="save-template-field">
          <label className="save-template-label">Цвет</label>
          <div className="category-color-palette save-template-palette" role="group" aria-label="Цвет шаблона">
            {TEMPLATE_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={"category-color-swatch" + (save.color === color ? " category-color-swatch--active" : "")}
                style={{ "--swatch-color": color }}
                onClick={() => save.setColor(color)}
                title={color}
                aria-label={`Цвет ${color}`}
                aria-pressed={save.color === color}
              />
            ))}
          </div>
        </div>

        {save.error && (
          <p className="form-error-banner" role="alert">{save.error}</p>
        )}

        <div className="task-modal-buttons">
          <button
            type="button"
            className="primary-btn"
            disabled={!save.name.trim() || save.isSaving}
            onClick={save.submit}
          >
            Сохранить
          </button>

          <button
            type="button"
            className="secondary-btn"
            onClick={save.close}
          >
            Отмена
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
