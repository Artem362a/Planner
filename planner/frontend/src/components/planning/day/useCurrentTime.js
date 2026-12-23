import { useEffect, useState } from "react";
import { useGlobalEvent } from "./useGlobalEvent";

/** Тик раз в минуту — двигает линию «сейчас» на таймлайне без перезагрузки. */
export function useCurrentTime() {
  const [currentTime, setCurrentTime] = useState(() => new Date());

  useEffect(() => {
    const timerId = window.setInterval(() => setCurrentTime(new Date()), 60_000);
    return () => window.clearInterval(timerId);
  }, []);

  // В фоновой вкладке таймеры замедляются.
  useGlobalEvent(document, "visibilitychange", () => {
    if (document.visibilityState === "visible") setCurrentTime(new Date());
  });

  return currentTime;
}
