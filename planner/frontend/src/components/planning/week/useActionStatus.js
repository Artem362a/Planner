import { useEffect, useRef, useState } from "react";
import { actionErrorText } from "../../../utils/actionError";
import { reportChangeFailure } from "./changeFailures";

// Одно на всю страницу: почему не удалось последнее действие окна и идёт ли сохранение.
// Отказы в изменениях самого календаря — в changeFailures.
export default function useActionStatus() {
  const [actionError, setActionError] = useState("");
  // Защита от двойного сабмита при медленной сети (дубликаты задач).
  const [isSaving, setIsSaving] = useState(false);
  // Окна зовут clearError при открытии и закрытии: номер сменился — окно уже другое.
  const dialogRef = useRef(0);

  useEffect(() => () => { dialogRef.current += 1; }, []);

  function clearError() {
    dialogRef.current += 1;
    setActionError("");
  }

  function reportFailure(error, fallback) {
    console.error(error);
    setActionError(actionErrorText(error, fallback));
  }

  // action(isStillOpen) — ответ может прийти, когда окно уже закрыли. Об отказе
  // тогда сообщаем над календарём, с именем того, что сохраняли.
  async function runSaving(action, fallback, name) {
    if (isSaving) return;
    clearError();
    const dialog = dialogRef.current;
    const isStillOpen = () => dialogRef.current === dialog;
    try {
      setIsSaving(true);
      await action(isStillOpen);
    } catch (e) {
      if (isStillOpen()) reportFailure(e, fallback);
      else reportChangeFailure(name, e, fallback);
    } finally {
      setIsSaving(false);
    }
  }

  return { actionError, setActionError, clearError, reportFailure, isSaving, runSaving };
}
