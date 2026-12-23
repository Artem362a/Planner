import { useEffect, useEffectEvent } from "react";

/** Подписка window или document; обработчик всегда видит последний рендер. */
export function useGlobalEvent(target, type, handler) {
  const onEvent = useEffectEvent(handler);

  useEffect(() => {
    const listener = (event) => onEvent(event);
    target.addEventListener(type, listener);
    return () => target.removeEventListener(type, listener);
  }, [target, type]);
}
