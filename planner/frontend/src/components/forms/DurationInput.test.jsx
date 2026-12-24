import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DurationInput from "./DurationInput";

let root, container, changed;
function Harness({ initial = "" }) {
  const [value, setValue] = useState(initial);
  return <><DurationInput id="duration-hours" name="duration" value={value}
    onValueChange={next => { changed(next); setValue(next); }} /><button>Вне поля</button></>;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  changed = vi.fn();
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
const hours = () => container.querySelector('[aria-label="Часы длительности"]');
const minutes = () => container.querySelector('[aria-label="Минуты длительности"]');
const fill = (input, value) => act(async () => {
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
});
const key = (input, name) => act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));

// Как с клавиатуры: каждая цифра попадает в поле с фокусом, выделенное заменяется.
const typeDigits = async digits => {
  for (const digit of digits) {
    const input = document.activeElement;
    await fill(input, input.value.slice(0, input.selectionStart) + digit + input.value.slice(input.selectionEnd));
  }
};
const leave = () => act(async () => container.querySelector("button").focus());
const saved = () => container.querySelector('[name="duration"]').value;

it.each([
  ["130", "1:30"], ["045", "0:45"], ["0130", "1:30"], ["1030", "10:30"], ["2", "2:00"],
])("reads the typed digits %s as %s", async (digits, expected) => {
  await act(async () => root.render(<Harness />));
  expect(hours().placeholder).toBe("-"); expect(minutes().placeholder).toBe("--");
  await act(async () => hours().focus());
  await typeDigits(digits);
  expect(document.activeElement).toBe(minutes());
  await leave();
  expect(saved()).toBe(expected);
});

it("takes both digits before a typed colon as hours", async () => {
  await act(async () => root.render(<Harness />));
  await act(async () => hours().focus());
  await typeDigits("12");
  await key(document.activeElement, ":");
  expect(saved()).toBe("12:");
  await leave();
  expect(saved()).toBe("12:00");
});

it("lets the hours be corrected to two digits when the minutes are set", async () => {
  await act(async () => root.render(<Harness initial="3:30" />));
  await act(async () => hours().focus());
  await typeDigits("12");
  expect(document.activeElement).toBe(minutes());
  expect(saved()).toBe("12:30");
});

it("accepts a single hour digit, a colon, and minutes", async () => {
  await act(async () => root.render(<Harness />));
  await fill(hours(), "1"); await key(document.activeElement, ":");
  expect(document.activeElement).toBe(minutes());
  await fill(minutes(), "30");
  await leave();
  expect(saved()).toBe("1:30");
});

it("keeps durations beyond 24 hours and marks invalid minutes", async () => {
  await act(async () => root.render(<Harness initial="48:00" />));
  expect(hours().value).toBe("48");
  await fill(minutes(), "75");
  expect(minutes().getAttribute("aria-invalid")).toBe("true");
  await act(async () => container.querySelector("button").focus());
  expect(container.querySelector('[name="duration"]').value).toBe("48:75");
});

it("uses arrow keys for adjustment and completes minutes without hours", async () => {
  await act(async () => root.render(<Harness />));
  await fill(minutes(), "30");
  await key(minutes(), "ArrowUp");
  await act(async () => container.querySelector("button").focus());
  expect(container.querySelector('[name="duration"]').value).toBe("0:31");
});

it("accepts a pasted complete duration into either segment", async () => {
  await act(async () => root.render(<Harness />));
  await act(async () => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { getData: () => "0130" } });
    hours().dispatchEvent(event);
  });
  expect(hours().value).toBe("01"); expect(minutes().value).toBe("30");
});

it.each([
  ["2:15", "130", "1:30"], ["10:30", "045", "0:45"], ["2:15", "1030", "10:30"], ["0:45", "130", "1:30"],
  ["3:30", "1245", "12:45"],
])("retypes %s with the digits %s as %s", async (initial, digits, expected) => {
  await act(async () => root.render(<Harness initial={initial} />));
  await act(async () => hours().focus());
  await typeDigits(digits);
  await leave();
  expect(saved()).toBe(expected);
});

it("retypes a duration that was typed and left before", async () => {
  await act(async () => root.render(<Harness />));
  await act(async () => hours().focus());
  await typeDigits("045");
  await leave();
  await act(async () => hours().focus());
  await typeDigits("130");
  await leave();
  expect(saved()).toBe("1:30");
});

it.each([
  ["a click", () => act(async () => minutes().click())],
  ["a colon", () => key(minutes(), ":")],
  ["an arrow", () => key(minutes(), "ArrowRight")],
  ["Delete", () => key(minutes(), "Delete")],
])("takes the hours as finished after %s", async (_name, finish) => {
  await act(async () => root.render(<Harness initial="2:15" />));
  await act(async () => hours().focus());
  await typeDigits("13");
  await finish();
  await act(async () => minutes().select());
  await typeDigits("05");
  await leave();
  expect(saved()).toBe("13:05");
});
