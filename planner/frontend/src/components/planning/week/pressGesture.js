// Мышь тянет сразу после порога; палец — только после удержания, а до него
// жест принадлежит прокрутке страницы.
export const MOUSE_START_PX = 5;
export const TOUCH_HOLD_MS = 450;
export const TOUCH_SLOP_PX = 10;

// Клик после касания приходит отдельным событием, после мыши — сразу за pointerup.
const TOUCH_CLICK_MS = 500;

// Гасит один клик (и меню, которое Windows открывает после долгого касания):
// нажатие уже отработало как жест.
function swallowClick(ms) {
  function stop(event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "click") end();
  }
  function end() {
    clearTimeout(timer);
    window.removeEventListener("click", stop, true);
    window.removeEventListener("contextmenu", stop, true);
    window.removeEventListener("pointerdown", end, true);
  }
  const timer = setTimeout(end, ms);
  window.addEventListener("click", stop, true);
  window.addEventListener("contextmenu", stop, true);
  window.addEventListener("pointerdown", end, true);
}

/**
 * Одно нажатие от pointerdown до отпускания. Фазы:
 *   pressed  — ещё не ясно, клик это, прокрутка или перетаскивание;
 *   held     — палец удержали: отпустит — onHold, поведёт — перетаскивание;
 *   dragging — тянем, до onDrop или onCancel;
 *   spent    — жест отменён (Esc, скрытая вкладка), ждём отпускания.
 * Точки — { x, y } в координатах окна.
 * isBar — нажали на полоску: даже если тянуть её нельзя, движение мышью — уже не клик.
 */
export default function createPressGesture({ onStart, onMove, onDrop, onCancel, onHold }) {
  let press = null;

  function begin(event, { subject, draggable, isBar }) {
    end();
    const isTouch = event.pointerType === "touch" || event.pointerType === "pen";
    if (event.button !== 0 || !event.isPrimary || (!isTouch && !isBar)) return;

    press = {
      id: event.pointerId, isTouch, subject, draggable, target: event.target,
      phase: "pressed", x: event.clientX, y: event.clientY,
    };
    if (isTouch) press.timer = setTimeout(hold, TOUCH_HOLD_MS);

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", abort);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("contextmenu", onMenu, true);
    document.addEventListener("visibilitychange", cancel);
    // На самом элементе: касание приходит ему, даже если React его уже убрал.
    press.target.addEventListener("touchmove", stopScroll, { passive: false });
  }

  function end() {
    if (!press) return;
    const { target, timer, phase } = press;
    clearTimeout(timer);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", release);
    window.removeEventListener("pointercancel", abort);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("contextmenu", onMenu, true);
    document.removeEventListener("visibilitychange", cancel);
    target.removeEventListener("touchmove", stopScroll);
    press = null;
    if (phase === "held" || phase === "dragging") onCancel();
  }

  // Отменить, но дождаться отпускания: его клик тоже не должен сработать.
  function cancel() {
    if (!press) return;
    const { phase } = press;
    clearTimeout(press.timer);
    if (phase !== "pressed") press.phase = "spent";
    else end();
    if (phase === "held" || phase === "dragging") onCancel();
  }

  function hold() {
    press.phase = "held";
    if (press.draggable) onStart(press.subject, press);
  }

  function move(event) {
    if (!press || event.pointerId !== press.id) return;
    const point = { x: event.clientX, y: event.clientY };
    const distance = Math.hypot(point.x - press.x, point.y - press.y);

    if (press.phase === "dragging") {
      // Кнопку отпустили там, откуда событие не пришло.
      if (!press.isTouch && event.buttons === 0) end();
      else onMove(point);
    } else if (press.phase === "pressed" && press.isTouch) {
      if (distance > TOUCH_SLOP_PX) end(); // это прокрутка
    } else if (press.phase !== "spent" && distance > (press.isTouch ? TOUCH_SLOP_PX : MOUSE_START_PX)) {
      if (!press.draggable) {
        press.phase = "spent";
        return;
      }
      if (press.phase === "pressed") onStart(press.subject, press);
      press.phase = "dragging";
      onMove(point);
    }
  }

  function release(event) {
    if (!press || event.pointerId !== press.id) return;
    const { phase, isTouch, subject, draggable } = press;
    press.phase = "released"; // дальше решаем сами, end() не должен отменить
    end();
    if (phase === "pressed") return; // обычный клик
    swallowClick(isTouch ? TOUCH_CLICK_MS : 0);
    if (phase === "dragging") onDrop({ x: event.clientX, y: event.clientY });
    if (phase === "held") {
      if (draggable) onCancel();
      onHold(subject);
    }
  }

  function abort(event) {
    if (press && event.pointerId === press.id) end();
  }

  function onKey(event) {
    if (event.key !== "Escape" || press.phase === "pressed") return;
    event.stopPropagation();
    cancel();
  }

  // Android шлёт contextmenu, пока палец ещё держат: окно откроет отпускание.
  function onMenu(event) {
    if (!press.isTouch) return end();
    event.preventDefault();
    event.stopPropagation();
  }

  function stopScroll(event) {
    if (press && press.phase !== "pressed" && event.cancelable) event.preventDefault();
  }

  return { begin, cancel, end };
}
