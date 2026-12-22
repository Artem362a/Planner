import { act, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ModalDialog from "./ModalDialog";

let container;
let root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const byId = (id) => document.getElementById(id);
const click = async (id) => {
  byId(id).focus();
  await act(async () => byId(id).click());
};
/** true, если браузер сам перенёс бы фокус дальше. */
const tab = (shiftKey = false) =>
  document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true })
  );

function Page({ autoFocus = false }) {
  const [open, setOpen] = useState([]);
  const toggle = (name) => setOpen((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  return (
    <>
      <button id="opener" onClick={() => toggle("form")} />
      {open.includes("form") && (
        <ModalDialog id="form" aria-label="Форма">
          <input id="first" autoFocus={autoFocus} />
          <button id="swap" onClick={() => setOpen(["conflict"])} />
          <button id="nested" onClick={() => toggle("manager")} />
          <button id="last" onClick={() => toggle("form")} />
          <button disabled />
          <button tabIndex={-1} />
        </ModalDialog>
      )}
      {open.includes("conflict") && (
        <ModalDialog id="conflict" aria-label="Конфликт">
          <button id="back" onClick={() => setOpen(["form"])} />
          <button id="done" onClick={() => setOpen([])} />
        </ModalDialog>
      )}
      {open.includes("manager") && (
        <ModalDialog id="manager" aria-label="Категории">
          <button id="only" onClick={() => toggle("manager")} />
        </ModalDialog>
      )}
    </>
  );
}

const render = (props) => act(async () => root.render(<StrictMode><Page {...props} /></StrictMode>));

it("takes focus on opening and returns it on closing", async () => {
  await render();
  await click("opener");
  expect(document.activeElement).toBe(byId("form"));
  expect(byId("form").getAttribute("role")).toBe("dialog");
  expect(byId("form").getAttribute("aria-modal")).toBe("true");
  await click("last");
  expect(document.activeElement).toBe(byId("opener"));
});

it("leaves focus on the field that asked for it and still returns it to the opener", async () => {
  await render({ autoFocus: true });
  await click("opener");
  expect(document.activeElement).toBe(byId("first"));
  await click("last");
  expect(document.activeElement).toBe(byId("opener"));
});

it("keeps Tab inside the dialog", async () => {
  await render();
  await click("opener");
  expect(tab()).toBe(true);
  tab(true);
  expect(document.activeElement).toBe(byId("last"));
  expect(tab()).toBe(false);
  expect(document.activeElement).toBe(byId("first"));
  expect(tab()).toBe(true);
  tab(true);
  expect(document.activeElement).toBe(byId("last"));

  document.activeElement.blur();
  tab();
  expect(document.activeElement).toBe(byId("first"));
});

it("traps Tab only in the top dialog and returns focus to the one below", async () => {
  await render();
  await click("opener");
  await click("nested");
  expect(document.activeElement).toBe(byId("manager"));
  byId("only").focus();
  tab();
  expect(document.activeElement).toBe(byId("only"));
  await click("only");
  expect(document.activeElement).toBe(byId("nested"));
  byId("last").focus();
  tab();
  expect(document.activeElement).toBe(byId("first"));
});

it("remembers the opener when one dialog replaces another", async () => {
  await render();
  await click("opener");
  await click("swap");
  expect(document.activeElement).toBe(byId("conflict"));
  await click("back");
  expect(document.activeElement).toBe(byId("form"));
  await click("swap");
  await click("done");
  expect(document.activeElement).toBe(byId("opener"));
});
