import { useState } from "react";
import { actionErrorText } from "../../../utils/actionError";

// Одно на всю страницу: почему не удалось последнее действие и идёт ли сохранение.
export default function useActionStatus() {
  const [actionError, setActionError] = useState("");
  // Защита от двойного сабмита при медленной сети (дубликаты задач).
  const [isSaving, setIsSaving] = useState(false);

  function clearError() {
    setActionError("");
  }

  function reportFailure(error, fallback) {
    console.error(error);
    setActionError(actionErrorText(error, fallback));
  }

  async function runSaving(action, fallback) {
    if (isSaving) return;
    clearError();
    try {
      setIsSaving(true);
      await action();
    } catch (e) {
      reportFailure(e, fallback);
    } finally {
      setIsSaving(false);
    }
  }

  return { actionError, setActionError, clearError, reportFailure, isSaving, runSaving };
}
