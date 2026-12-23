import TemplateColorPicker from "../TemplateColorPicker";
import { TEMPLATE_COLORS } from "../../../utils/colors";

export default function WeekTemplateBanner({ editing, isSaving }) {
  return (
    <div className="template-edit-banner">
      <div className="template-edit-banner-main">
        <span className="template-edit-banner-label">✎ Шаблон:</span>
        <input
          type="text"
          className="template-edit-banner-name"
          aria-label="Название шаблона"
          value={editing.name}
          onChange={(e) => editing.setName(e.target.value)}
          placeholder="Название шаблона"
        />
        <TemplateColorPicker colors={TEMPLATE_COLORS} value={editing.color} onChange={editing.setColor} />
      </div>
      <div className="template-edit-banner-actions">
        <button
          type="button"
          className="primary-btn"
          onClick={editing.save}
          disabled={isSaving}
        >
          Сохранить шаблон
        </button>
        <button
          type="button"
          className="secondary-btn"
          onClick={editing.cancel}
        >
          Отмена
        </button>
      </div>
    </div>
  );
}
