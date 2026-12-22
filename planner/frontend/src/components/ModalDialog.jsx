import { useEffect, useRef, useState } from "react";

const TABBABLE = "a[href], button, input, select, textarea, summary, [tabindex]";

// Открытые окна, верхнее — последнее.
const openDialogs = [];

function tabbableIn(node) {
  return [...node.querySelectorAll(TABBABLE)].filter(
    (element) => !element.disabled && element.tabIndex >= 0 && (element.checkVisibility?.({ visibilityProperty: true }) ?? true)
  );
}

/**
 * Рамка модального окна: роль, фокус внутри окна и возврат фокуса при закрытии.
 * Вид, фон и закрытие остаются за родителем. Имя окна — `aria-labelledby` или `aria-label`.
 */
export default function ModalDialog({ as = "div", style, children, ...props }) {
  const Tag = as;
  const nodeRef = useRef(null);
  // Запоминаем при первом рендере: autoFocus внутри окна сработает раньше эффекта.
  // Кнопка, открывшая окно, может исчезнуть — тогда фокус вернётся окну под ним.
  const [returnTargets] = useState(() => {
    const below = openDialogs.at(-1);
    return [document.activeElement, ...(below ? [below.node, ...below.returnTargets] : [])];
  });

  useEffect(() => {
    const node = nodeRef.current;
    const entry = { node, returnTargets };
    openDialogs.push(entry);
    if (!node.contains(document.activeElement)) node.focus({ preventScroll: true });

    function keepTabInside(event) {
      if (event.key !== "Tab" || event.defaultPrevented || openDialogs.at(-1) !== entry) return;
      const items = tabbableIn(node);
      const current = document.activeElement;
      const edge = event.shiftKey ? items[0] : items.at(-1);
      const leaving =
        !items.length || current === edge || !node.contains(current) || (event.shiftKey && current === node);
      if (!leaving) return;
      event.preventDefault();
      ((event.shiftKey ? items.at(-1) : items[0]) ?? node).focus();
    }

    document.addEventListener("keydown", keepTabInside);
    return () => {
      document.removeEventListener("keydown", keepTabInside);
      openDialogs.splice(openDialogs.indexOf(entry), 1);
      // Фокус уже перешёл в другое место — не забираем его.
      if (document.activeElement && document.activeElement !== document.body) return;
      returnTargets.find((element) => element?.isConnected && element !== document.body)?.focus({ preventScroll: true });
    };
  }, [returnTargets]);

  return (
    <Tag ref={nodeRef} role="dialog" aria-modal="true" tabIndex={-1} {...props} style={{ outline: "none", ...style }}>
      {children}
    </Tag>
  );
}
