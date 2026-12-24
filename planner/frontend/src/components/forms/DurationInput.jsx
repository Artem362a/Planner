import { useRef } from "react";
import { completeDurationInput, formatDurationInput } from "../../utils/durationInput";

/**
 * Длительность «Ч:ММ»: первая цифра — часы, дальше сразу минуты («130» — 1:30).
 * Для 10 и более часов четвёртая цифра сдвигает набранное влево: «1030» — 10:30.
 */
export default function DurationInput({ id, name, value, onValueChange }) {
  const hoursRef = useRef(null);
  const minutesRef = useRef(null);
  // Две цифры, только что набранные поверх часов готовой длительности: это могут
  // быть и часы («12» в 3:30 — 12:30), и начало новой длительности («130» — 1:30).
  const retypedRef = useRef("");
  const [hours = "", minutes = ""] = value.split(":");
  const setPart = (part, next) => {
    const h = part === "hours" ? next : hours;
    const m = part === "minutes" ? next : minutes;
    onValueChange(h || m ? `${h}:${m}` : "");
  };
  const changeHours = event => {
    const next = event.target.value.replace(/\D/g, "").slice(0, 2);
    setPart("hours", next);
    // Если минуты уже есть, правят сами часы — даём набрать и вторую цифру.
    const isFull = next.length === (minutes ? 2 : 1);
    retypedRef.current = "";
    if (isFull && !event.nativeEvent.inputType?.startsWith("delete")) {
      if (minutes) retypedRef.current = next;
      focusPart(minutesRef);
    }
  };
  const changeMinutes = event => {
    const digits = event.target.value.replace(/\D/g, "");
    const retyped = retypedRef.current;
    retypedRef.current = "";
    if (retyped && digits.length === 1) onValueChange(`${retyped[0]}:${retyped[1]}${digits}`);
    else if (digits.length > 2 && hours.length < 2) onValueChange(`${hours}${digits[0]}:${digits.slice(1, 3)}`);
    else setPart("minutes", digits.slice(0, 2));
  };
  const focusPart = ref => { ref.current?.focus(); ref.current?.select(); };
  const keyDown = (event, part) => {
    if (/^(?::|Tab|Home|End|Backspace|Delete|Arrow.+)$/.test(event.key)) retypedRef.current = "";
    if (part === "hours" && (event.key === ":" || event.key === "ArrowRight")) {
      event.preventDefault(); focusPart(minutesRef);
    } else if (part === "minutes" && event.key === ":") {
      // «10:» — вторая цифра часов уже успела попасть в минуты.
      event.preventDefault();
      if (hours.length === 1 && minutes.length === 1) onValueChange(`${hours}${minutes}:`);
    } else if (part === "minutes" && (event.key === "ArrowLeft" || (event.key === "Backspace" && !minutes))) {
      event.preventDefault(); focusPart(hoursRef);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const current = Number(part === "hours" ? hours : minutes) || 0;
      const next = Math.max(0, Math.min(part === "hours" ? 99 : 59, current + (event.key === "ArrowUp" ? 1 : -1)));
      setPart(part, part === "hours" ? String(next) : String(next).padStart(2, "0"));
    }
  };

  return <div className="duration-input" role="group" aria-label="Длительность (Ч:ММ)"
    onClick={event => { retypedRef.current = ""; if (event.target === event.currentTarget) focusPart(hoursRef); }}
    onBlur={event => {
      if (event.currentTarget.contains(event.relatedTarget)) return;
      retypedRef.current = "";
      onValueChange(completeDurationInput(value));
    }}
    onPaste={event => {
      retypedRef.current = "";
      const text = event.clipboardData.getData("text").trim();
      if (/^(?:\d{3,4}|\d{1,2}:\d{2})$/.test(text)) {
        event.preventDefault(); onValueChange(formatDurationInput(text));
      }
    }}>
    <input ref={hoursRef} id={id} type="text" inputMode="numeric" className="duration-input-part"
      aria-label="Часы длительности" maxLength={2} placeholder="-" value={hours}
      onFocus={event => event.currentTarget.select()}
      onKeyDown={event => keyDown(event, "hours")}
      onChange={changeHours} />
    <span className="duration-input-separator" aria-hidden="true">:</span>
    <input ref={minutesRef} type="text" inputMode="numeric" className="duration-input-part"
      aria-label="Минуты длительности" maxLength={3} placeholder="--" value={minutes}
      aria-invalid={Number(minutes) > 59 || undefined}
      onFocus={event => event.currentTarget.select()}
      onKeyDown={event => keyDown(event, "minutes")}
      onChange={changeMinutes} />
    <input type="hidden" name={name} value={value} />
  </div>;
}
