import { useCallback, useEffect, useRef, useState } from "react";

const SAVE_DELAY_MS = 500;

/**
 * Поле «Начало дня». onChange получает каждое полное время, onSave (если есть) —
 * только итоговое: после паузы, при потере фокуса или при уходе с дня.
 */
export default function DayStartInput({ value, disabled, onChange, onSave }) {
  // Недописанное время браузер отдаёт как "": показываем его, но никому не сообщаем.
  const [isEmpty, setIsEmpty] = useState(false);
  const pendingRef = useRef(null); // { timer, save }

  const flush = useCallback(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingRef.current = null;
    pending.save();
  }, []);

  useEffect(() => flush, [flush]);

  const handleChange = (event) => {
    const next = event.target.value;
    setIsEmpty(!next);
    if (!next) return;
    onChange(next);
    if (!onSave) return;
    if (pendingRef.current) clearTimeout(pendingRef.current.timer);
    pendingRef.current = {
      save: () => onSave(next),
      timer: setTimeout(flush, SAVE_DELAY_MS),
    };
  };

  return (
    <input
      type="time"
      value={isEmpty ? "" : value}
      disabled={disabled}
      onChange={handleChange}
      onBlur={() => {
        setIsEmpty(false);
        flush();
      }}
    />
  );
}
