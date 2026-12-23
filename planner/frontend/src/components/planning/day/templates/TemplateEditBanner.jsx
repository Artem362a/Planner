import TemplateColorPicker from "../../TemplateColorPicker";
import { TEMPLATE_COLORS } from "../../../../utils/colors";

/** edit — раздел edit из useDayTemplates. */
export default function TemplateEditBanner({ edit }) {
  return (
    <div className="template-edit-banner">
      <div className="template-edit-banner-main">
        <span className="template-edit-banner-label">✎ Шаблон:</span>
        <input
          className="template-edit-banner-name"
          aria-label="Название шаблона"
          type="text"
          value={edit.name}
          onChange={(e) => edit.setName(e.target.value)}
          placeholder="Название шаблона"
        />
        <TemplateColorPicker colors={TEMPLATE_COLORS} value={edit.color} onChange={edit.setColor} />
      </div>
      <div className="template-edit-banner-actions">
        <button
          type="button"
          className="primary-btn"
          disabled={!edit.name.trim() || edit.isSaving}
          onClick={edit.submit}
        >
          Сохранить шаблон
        </button>
        <button
          type="button"
          className="secondary-btn"
          onClick={edit.cancel}
        >
          Отмена
        </button>
      </div>
    </div>
  );
}
