import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { errorText } from "../errorText";

/**
 * Окошко над днём в календаре недели: «сколько сделал в этот день» для
 * объёмной задачи. Рисуется в body (position: fixed), потому что сетка недели
 * обрезает всё, что выходит за её границы.
 */
export default function WeekVolumePopover({
  anchor,
  dayLabel,
  initialValue,
  unit,
  progressLabel,
  isDone,
  onSave,
  onToggleDone,
  onLateFailure,
  onClose,
}) {
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const boxRef = useRef(null);
  const inputRef = useRef(null);
  const openerRef = useRef(null);

  // Клик мимо окошка закрывает его через onClose: фокус остаётся у того, что нажали.
  const closeAndRestoreFocus = useCallback(() => {
    if (!boxRef.current) return; // уже закрыто, пока шло сохранение
    if (openerRef.current?.isConnected) openerRef.current.focus({ preventScroll: true });
    onClose();
  }, [onClose]);

  useEffect(() => {
    // В StrictMode эффект выполняется дважды, во второй раз в фокусе уже наше поле.
    openerRef.current ??= document.activeElement;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    function onPointerDown(event) {
      if (boxRef.current && !boxRef.current.contains(event.target)) onClose();
    }
    function onKey(event) {
      if (event.key === "Escape") closeAndRestoreFocus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose, closeAndRestoreFocus]);

  async function save() {
    const amount = value.trim() === "" ? 0 : Number(value);
    if (!Number.isInteger(amount) || amount < 0 || amount > 1_000_000) {
      setError("Целое число от 0");
      return;
    }
    try {
      setSaving(true);
      setError("");
      await onSave(amount);
      closeAndRestoreFocus();
    } catch (err) {
      if (boxRef.current) setError(errorText(err, "Не сохранилось"));
      else onLateFailure(err); // окошко закрыли, не дождавшись ответа
    } finally {
      setSaving(false);
    }
  }

  const width = 220;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.left + anchor.width / 2 - width / 2));
  const placeBelow = anchor.bottom + 170 < window.innerHeight;
  const style = placeBelow
    ? { left, top: anchor.bottom + 6, width }
    : { left, bottom: window.innerHeight - anchor.top + 6, width };

  return createPortal(
    <div ref={boxRef} className="week-volume-pop" style={style} role="dialog" aria-label={`Объём за ${dayLabel}`}>
      <div className="week-volume-pop-title">{dayLabel} · сделал</div>
      <form
        className="week-volume-pop-row"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          aria-label="Сколько сделано в этот день"
          placeholder="0"
          value={value}
          disabled={saving}
          onChange={(event) => setValue(event.target.value.replace(/[^\d]/g, "").slice(0, 7))}
        />
        {unit && <span className="week-volume-pop-unit">{unit}</span>}
        <button type="submit" className="week-volume-pop-save" disabled={saving}>
          {saving ? "…" : "Сохранить"}
        </button>
      </form>
      <div className="week-volume-pop-meta">{progressLabel}</div>
      {error && <div className="week-volume-pop-error" role="alert">{error}</div>}
      <button
        type="button"
        className="week-volume-pop-done"
        disabled={saving}
        onClick={() => {
          onToggleDone();
          closeAndRestoreFocus();
        }}
      >
        {isDone ? "Снять выполнение" : "Выполнено целиком"}
      </button>
    </div>,
    document.body
  );
}
