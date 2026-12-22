import { useState } from "react";
import { fetchWeekImportCandidates, importWeekTasksToDay } from "../../../../api/tasks";
import { errorText } from "../../errorText";

/** Импорт задач недели в день: в списке candidates у каждой есть key. */
export function useWeekImport({ dayString, isTemplateMode, loadTasks, watchView, onError }) {
  const [isOpen, setIsOpen] = useState(false);
  const [candidates, setCandidates] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState("");

  const open = async () => {
    if (isTemplateMode) return; // импорт из недели недоступен при редактировании шаблона
    const isSameView = watchView();
    onError("");
    setError("");
    setIsLoading(true);
    try {
      const items = await fetchWeekImportCandidates(dayString, 2, 7);
      if (!isSameView()) return;
      setCandidates(
        (items || []).map((item) => ({ ...item, key: `${item.week_task_id}_${item.import_day}` }))
      );
      setSelectedKeys([]);
      setIsOpen(true);
    } catch (e) {
      console.error(e);
      if (isSameView()) onError(errorText(e, "Не удалось загрузить задачи недели."));
    } finally {
      setIsLoading(false);
    }
  };

  const close = () => {
    setIsOpen(false);
    setCandidates([]);
    setSelectedKeys([]);
  };

  const toggle = (key) =>
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));

  const submit = async () => {
    const selected = candidates.filter((item) => selectedKeys.includes(item.key));
    if (selected.length === 0 || isImporting) return;

    const isSameView = watchView();
    setError("");
    setIsImporting(true);
    try {
      await importWeekTasksToDay(
        dayString,
        selected.map((item) => ({
          week_task_id: item.week_task_id,
          import_day: item.import_day,
          is_overdue: !!item.is_overdue,
        }))
      );
      if (isSameView()) await loadTasks();
      close();
    } catch (e) {
      console.error(e);
      setError(errorText(e, "Не удалось импортировать задачи."));
    } finally {
      setIsImporting(false);
    }
  };

  return { isOpen, candidates, selectedKeys, isLoading, isImporting, error, open, close, toggle, submit };
}
