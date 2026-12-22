import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import LoginPage from "./LoginPage";

vi.mock("../../api/auth", () => ({ loginUser: vi.fn().mockResolvedValue({ access_token: "t" }), saveToken: vi.fn() }));

const ORIGIN = window.location.origin;
let container, root, originalLocation;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  originalLocation = window.location;
  // jsdom refuses real navigation, so swap in a plain settable object.
  Object.defineProperty(window, "location", { configurable: true, writable: true, value: { origin: ORIGIN, href: `${ORIGIN}/login` } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Object.defineProperty(window, "location", { configurable: true, writable: true, value: originalLocation });
  vi.unstubAllGlobals();
});

it.each([
  ["/\\evil.example", "/"],
  ["/oauth/consent?request=a%2Fb&x=1", "/oauth/consent?request=a%2Fb&x=1"],
])("after login with return_to=%j opens %s on our origin", async (returnTo, expected) => {
  await act(async () => root.render(
    <MemoryRouter initialEntries={[`/login?return_to=${encodeURIComponent(returnTo)}`]}><LoginPage /></MemoryRouter>
  ));
  await act(async () => container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(new URL(window.location.href, `${ORIGIN}/login`).href).toBe(ORIGIN + expected);
});
