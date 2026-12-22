import { useState } from "react";

const NOTHING = { taskId: null, side: null };

/** Строка под курсором и её край ("top" / "bottom"), у которого видна кнопка вставки. */
export function useInsertHover() {
  const [hover, setHover] = useState(NOTHING);
  const hide = () => setHover(NOTHING);

  return {
    taskId: hover.taskId,
    side: hover.side,
    show: (taskId, side = null) => setHover({ taskId, side }),
    hide,
    followPointer: (e, taskId) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const y = e.clientY - rect.top;
      let side = null;
      if (y <= rect.height * 0.2) side = "top";
      else if (y >= rect.height * 0.8) side = "bottom";
      setHover({ taskId, side });
    },
    handleLeave: (e) => {
      const next = e.relatedTarget;
      if (next instanceof HTMLElement && next.closest(".day-hover-insert")) return;
      hide();
    },
  };
}
