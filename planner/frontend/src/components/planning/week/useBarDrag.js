import { useEffect, useEffectEvent, useRef, useState } from "react";
import createPressGesture from "./pressGesture";
import { NEXT_MONDAY, PREVIOUS_SUNDAY, canDrag, columnAt, dayAt, dragChange, visibleEdges } from "./weekDrag";
import { isRecurring } from "./weekTasks";

// У края видимой части сетка прокручивается сама: на телефоне видно лишь пару дней.
// Чем ближе к краю, тем быстрее: иначе не остановиться на крайнем видимом дне.
const SCROLL_ZONE_PX = 40;
const SCROLL_MIN_STEP_PX = 2;
const SCROLL_MAX_STEP_PX = 10;

function scrollSpeed(depth) {
  const share = Math.min(1, depth / SCROLL_ZONE_PX);
  return SCROLL_MIN_STEP_PX + (SCROLL_MAX_STEP_PX - SCROLL_MIN_STEP_PX) * share;
}

// Насколько двинуть указатель, чтобы боковая колонка, возникшая под ним, сработала.
const SIDE_ENTRY_PX = 6;
// У края экрана двигаться некуда: если колонка приехала под палец, хватит задержаться.
const SIDE_REST_MS = 400;

const isSide = (day) => day === PREVIOUS_SUNDAY || day === NEXT_MONDAY;

function measure(grid) {
  const box = grid.getBoundingClientRect();
  const names = grid.querySelector(".week-grid-cell--corner").getBoundingClientRect();
  const track = grid.querySelector(".week-grid-days-track").getBoundingClientRect();
  return {
    top: box.top,
    bottom: box.bottom,
    track,
    visibleLeft: Math.max(track.left, names.right),
    visibleRight: box.right,
  };
}

/** Следит, над каким днём указатель, и прокручивает сетку у края. */
function trackPointer(grid, withSides, startPoint, onChange) {
  let point = startPoint;
  let frame = 0;
  // Колонка появилась под неподвижным указателем: { day, x } до явного движения в неё.
  let ignoredSide = null;
  let restTimer = 0;
  let lastDay = null;
  let scrolled = 0; // куда сетка крутилась в последний раз

  function ignoreSide(side) {
    clearTimeout(restTimer);
    ignoredSide = side;
  }

  function currentDay(movedByUser) {
    const area = measure(grid);
    if (point.y < area.top || point.y > area.bottom) return null;

    const day = dayAt(point.x, area, withSides, scrolled);
    if (ignoredSide && ignoredSide.day !== day) ignoreSide(null);
    if (!isSide(day)) return day;
    if (!movedByUser && !ignoredSide && lastDay !== day) {
      ignoreSide({ day, x: point.x });
      // Полоску, взятую под самой колонкой, задержка не уносит: там есть куда двинуть.
      if (scrolled) restTimer = setTimeout(enterSide, SIDE_REST_MS);
    }
    if (!ignoredSide) return day;

    const entered = (point.x - ignoredSide.x) * Math.sign(day);
    if (movedByUser && entered >= SIDE_ENTRY_PX) {
      ignoreSide(null);
      return day;
    }
    return day === NEXT_MONDAY ? 6 : 0;
  }

  // Полоску могли взять у самого края, поэтому крутим только в сторону движения.
  function scrollStep() {
    const { top, bottom, visibleLeft, visibleRight } = measure(grid);
    if (point.y < top || point.y > bottom) return 0;
    const right = point.x - (visibleRight - SCROLL_ZONE_PX);
    const left = visibleLeft + SCROLL_ZONE_PX - point.x;
    if (right > 0 && point.x > startPoint.x) return scrollSpeed(right);
    if (left > 0 && point.x < startPoint.x) return -scrollSpeed(left);
    return 0;
  }

  function report(movedByUser) {
    lastDay = currentDay(movedByUser);
    onChange({ day: lastDay, edges: visibleEdges(measure(grid)) });
  }

  function enterSide() {
    ignoreSide(null);
    report(true);
  }

  function scroll() {
    frame = 0;
    const before = grid.scrollLeft;
    grid.scrollLeft += scrollStep();
    if (grid.scrollLeft === before) return;
    scrolled = Math.sign(grid.scrollLeft - before);
    report(false);
    frame = requestAnimationFrame(scroll);
  }

  currentDay(false);
  return {
    move(nextPoint) {
      point = nextPoint;
      report(true);
      if (!frame) frame = requestAnimationFrame(scroll);
    },
    stop() {
      cancelAnimationFrame(frame);
      clearTimeout(restTimer);
    },
  };
}

// Где строка задачи внутри рамки сетки: на её высоте боковая колонка показывает цель.
function rowBox(grid, row) {
  const rect = row.getBoundingClientRect();
  return { top: rect.top - grid.getBoundingClientRect().top, height: rect.height };
}

/**
 * Перетаскивание полосок недели мышью и пальцем.
 * drag — { taskId, grip, from, day, withSides, row, edges } или null; onDrop(task, change)
 * получает готовое изменение, onHold(task) — палец подержали и отпустили.
 */
export default function useBarDrag(view, { onDrop, onHold }) {
  const { store, weekStart, week, isTemplateMode } = view;
  const [drag, setDrag] = useState(null);
  const gridRef = useRef(null);
  const gestureRef = useRef(null);

  const drop = useEffectEvent((taskId, finished) => {
    const task = store.find(taskId); // за время жеста задачу могли перечитать
    const change = task && dragChange(task, finished, weekStart, { insideWeek: isTemplateMode });
    if (change) onDrop(task, change);
  });
  const hold = useEffectEvent((taskId) => {
    const task = store.find(taskId);
    if (task) onHold(task);
  });

  // Смена недели и вход в шаблон обрывают жест вместе со старым экраном.
  useEffect(() => {
    let current = null;
    let pointer = null;

    function update({ day, edges }) {
      const isSame = day === current.day &&
        edges.atStart === current.edges.atStart && edges.atEnd === current.edges.atEnd;
      if (isSame) return;
      current = { ...current, day, edges };
      setDrag(current);
    }

    function finish() {
      pointer?.stop();
      const finished = current;
      current = null;
      setDrag(null);
      return finished;
    }

    const gesture = createPressGesture({
      onStart({ row, ...started }, { x, y }) {
        const grid = gridRef.current;
        current = { ...started, day: started.from, row: rowBox(grid, row), edges: visibleEdges(measure(grid)) };
        pointer = trackPointer(grid, started.withSides, { x, y }, update);
        setDrag(current);
      },
      onMove: (point) => pointer.move(point),
      onDrop(point) {
        pointer.move(point);
        const finished = finish();
        drop(finished.taskId, finished);
      },
      onCancel: () => { if (current) finish(); },
      onHold: ({ taskId }) => hold(taskId),
    });
    gestureRef.current = gesture;
    return () => gesture.end();
  }, [week, isTemplateMode]);

  // Браузер спрашивает разрешение на прокрутку, только если непассивный
  // touchmove был на странице ещё до касания. Сам запрет — в pressGesture.
  useEffect(() => {
    const grid = gridRef.current;
    const keepCancelable = () => {};
    grid.addEventListener("touchmove", keepCancelable, { passive: false });
    return () => grid.removeEventListener("touchmove", keepCancelable);
  }, []);

  function press(event, task) {
    const { target, currentTarget: row, clientX } = event;
    if (target.closest(".week-row-actions, .week-row-drag")) return;

    const grip = target.closest("[data-grip]")?.dataset.grip;
    const track = row.querySelector(".week-grid-days-track").getBoundingClientRect();
    const from = grip ? columnAt(clientX, track) : null;
    gestureRef.current.begin(event, {
      subject: {
        taskId: task.id, grip, from, row,
        withSides: !isTemplateMode && !isRecurring(task),
      },
      isBar: !!grip,
      draggable: from !== null && canDrag(task, grip, from, weekStart),
    });
  }

  return { drag, gridRef, press };
}
