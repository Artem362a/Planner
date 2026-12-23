/** Подсветка задачи в режиме «🔔»: её можно отметить или она уже отмечена. */
export function remindModeClass(task, remindMode) {
  if (!remindMode || task.status === 1) return "";
  return " remind-pickable" + (task.remind_lead_min != null ? " remind-picked" : "");
}
