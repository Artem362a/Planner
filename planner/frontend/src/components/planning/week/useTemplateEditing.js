import { useState } from "react";
import { updateWeekTemplate } from "../../../api/tasks";
import { TEMPLATE_COLORS } from "../../../utils/colors";
import { weekTaskToTemplateTask } from "./weekTemplates";

/** Режим шаблона: его задачи правятся прямо в календаре недели и уходят на сервер целиком. */
export default function useTemplateEditing(view, status, onSaved) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(TEMPLATE_COLORS[0]);

  function start(template) {
    setName(template.name);
    setColor(template.color || TEMPLATE_COLORS[0]);
    view.openTemplate(template);
  }

  function cancel() {
    status.clearError();
    view.closeTemplate();
  }

  async function save() {
    const template = view.editingTemplate;
    if (!template) return;

    await status.runSaving(async () => {
      const updated = await updateWeekTemplate(template.id, {
        name: name.trim() || template.name,
        color,
        tasks: view.tasks.map((task) => ({
          ...weekTaskToTemplateTask(task, view.weekStart),
          status: 0, // отметки, поставленные при правке, в шаблон не попадают
        })),
      });
      onSaved(updated);
      if (view.isOnScreen()) cancel();
    }, "Не удалось сохранить шаблон", template.name);
  }

  return { name, setName, color, setColor, start, cancel, save };
}
