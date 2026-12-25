import { useSyncExternalStore } from "react";
import { actionErrorText } from "../../../utils/actionError";

// Отказ может прийти, когда на экране другая неделя, шаблон или вовсе другая
// страница. Поэтому список живёт отдельно от страницы, а убирает его только
// сам пользователь: иначе сообщение пропадало бы непрочитанным.
let failures = [];
const listeners = new Set();

function update(next) {
  failures = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** name — чьё изменение не сохранилось; null, если оно не об одной задаче. */
export function reportChangeFailure(name, error, fallback) {
  console.error(error);
  const reason = actionErrorText(error, fallback);
  const text = name ? `«${name}»: ${reason}` : reason;
  if (!failures.includes(text)) update([...failures, text]);
}

export function clearChangeFailures() {
  update([]);
}

export function useChangeFailures() {
  return useSyncExternalStore(subscribe, () => failures);
}
