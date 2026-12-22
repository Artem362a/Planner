import { useState } from "react";

/**
 * Вызывает reset прямо в том рендере, где сменился key, — прежнее состояние не
 * успевает показаться.
 */
export function useResetOnChange(key, reset) {
  const [previousKey, setPreviousKey] = useState(key);
  if (key === previousKey) return;
  setPreviousKey(key);
  reset();
}
