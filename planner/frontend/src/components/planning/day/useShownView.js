import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * Что сейчас на экране: день или шаблон (day: null). Объект меняется при каждом
 * переключении, поэтому ответ, начатый до него, узнаётся по старому объекту.
 */
export function useShownView(dayString, isTemplateMode) {
  const viewRef = useRef({ day: null });

  useLayoutEffect(() => {
    viewRef.current = { day: isTemplateMode ? null : dayString };
    return () => { viewRef.current = { day: null }; };
  }, [dayString, isTemplateMode]);

  /** Возвращает проверку, что с этого момента день или шаблон не переключали. */
  const watchView = useCallback(() => {
    const view = viewRef.current;
    return () => viewRef.current === view;
  }, []);

  return { viewRef, viewKey: `${dayString}|${isTemplateMode}`, watchView };
}
