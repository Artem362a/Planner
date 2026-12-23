import { useState } from "react";
import ModalDialog from "../../ModalDialog";
import { TEMPLATE_COLORS } from "../../../utils/colors";

export default function SaveWeekTemplateModal({ errorNotice, isSaving, onSave, onClose }) {
  const [name, setName] = useState("");
  const [selectedColor, setSelectedColor] = useState(TEMPLATE_COLORS[0]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <ModalDialog aria-labelledby="week-save-template-title" className="modal" onClick={(e) => e.stopPropagation()}>
        <h3 id="week-save-template-title">Новый шаблон недели</h3>

        <div className="template-name-row">
          <span className="template-name-label">Название:</span>
          <input
            type="text"
            className="template-name-input"
            aria-label="Название шаблона"
            placeholder="Например, Учёба + спорт + дом"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="save-template-field">
          <span className="template-name-label">Цвет:</span>
          <div className="category-color-palette week-tpl-edit-palette" role="group" aria-label="Цвет шаблона">
            {TEMPLATE_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={
                  "category-color-swatch" +
                  (selectedColor === color
                    ? " category-color-swatch--active"
                    : "")
                }
                style={{ "--swatch-color": color }}
                onClick={() => setSelectedColor(color)}
                title={color}
                aria-label={`Цвет ${color}`}
                aria-pressed={selectedColor === color}
              />
            ))}
          </div>
        </div>

        {errorNotice}

        <div className="modal-buttons">
          <button
            type="button"
            className="week-add-btn"
            onClick={() => onSave(name, selectedColor)}
            disabled={isSaving}
          >
            Сохранить
          </button>

          <button
            type="button"
            className="modal-cancel-btn"
            onClick={onClose}
          >
            Отмена
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
