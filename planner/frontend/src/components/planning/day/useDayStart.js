import { useCallback, useEffect, useRef, useState } from "react";
import { fetchDaySettings, saveDaySettings } from "../../../api/tasks";
import { errorText } from "../errorText";
import { useResetOnChange } from "./useResetOnChange";

export const DEFAULT_DAY_START = "06:00";

/** Начало дня; в режиме шаблона — начало дня шаблона, которое сохраняет сам шаблон. */
export function useDayStart({ dayString, isTemplateMode, viewRef, viewKey, onError }) {
  const [savedDayStart, setSavedDayStart] = useState(DEFAULT_DAY_START);
  // Введённое, но ещё не сохранённое время.
  const [dayStartEdit, setDayStartEdit] = useState(null);
  const saveRef = useRef(Promise.resolve());

  useResetOnChange(viewKey, () => {
    if (!isTemplateMode) setDayStartEdit(null);
  });

  const loadDayStart = useCallback(() => {
    const view = viewRef.current;
    if (view.day !== dayString) return Promise.resolve();

    const readSettings = async () => {
      let saves;
      let settings;
      do {
        // Недавний ввод мог ещё не дойти до сервера — иначе получим старое время.
        // Если время сохранили во время загрузки, ответ устарел: читаем заново.
        saves = saveRef.current;
        await saves;
        settings = await fetchDaySettings(dayString);
      } while (viewRef.current === view && saveRef.current !== saves);
      return settings;
    };

    return readSettings().then((settings) => {
      if (viewRef.current === view) setSavedDayStart(settings?.start_time || DEFAULT_DAY_START);
    });
  }, [dayString, viewRef]);

  useEffect(() => {
    if (isTemplateMode) return;
    const view = viewRef.current;
    loadDayStart().catch((err) => {
      console.error(err);
      if (viewRef.current === view) setSavedDayStart(DEFAULT_DAY_START);
    });
  }, [loadDayStart, isTemplateMode, viewRef]);

  // Запросы идут по очереди, чтобы на сервере осталось последнее введённое время.
  const saveDayStart = (value) => {
    // Не watchView: при смене дня несохранённое время досылается уже после переключения.
    const isShown = () => viewRef.current.day === dayString;
    const clearEdit = () => setDayStartEdit((prev) => (prev === value ? null : prev));
    saveRef.current = saveRef.current
      .then(() => saveDaySettings(dayString, value))
      .then(() => {
        if (!isShown()) return;
        setSavedDayStart(value);
        clearEdit();
      })
      .catch((err) => {
        console.error(err);
        onError(errorText(err, "Не удалось сохранить начало дня."));
        if (isShown()) clearEdit();
      });
  };

  return {
    dayStartTime: dayStartEdit ?? savedDayStart,
    setDayStartEdit,
    loadDayStart,
    saveDayStart,
  };
}
