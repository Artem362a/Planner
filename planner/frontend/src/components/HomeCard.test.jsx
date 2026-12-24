import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import HomeCard from "./HomeCard";

let root, container;
const Path = () => <output>{useLocation().pathname}</output>;
const render = (user, props) => act(async () => root.render(
  <MemoryRouter>
    <HomeCard className="day-card" title="Расписание на день" to="/day-plan" user={user} {...props}>
      <article>Задача</article><button>Важное</button><p>Пусто</p>
    </HomeCard>
    <Path />
  </MemoryRouter>
));
const click = (selector) => act(async () => container.querySelector(selector).click());
const path = () => container.querySelector("output").textContent;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it("opens only by the button until the settings are changed", async () => {
  await render({});
  expect(container.querySelector("h2").textContent).toBe("Расписание на день");
  await click("p");
  expect(path()).toBe("/");
  await click(".day-open-link");
  expect(path()).toBe("/day-plan");
});

it("hides the title but keeps the name of the card and the button", async () => {
  await render({ home_titles_hidden: true });
  expect(container.querySelector("h2")).toBeNull();
  expect(container.querySelector("section").getAttribute("aria-label")).toBe("Расписание на день");
  expect(container.querySelector(".card-header-row .day-open-link")).not.toBeNull();
});

it("opens by a click on an empty place, not on tasks and buttons", async () => {
  await render({ home_titles_hidden: true, home_cards_clickable: true });
  expect(container.querySelector(".card-header-row")).toBeNull();
  await click("article");
  await click("section button");
  expect(path()).toBe("/");
  await click("p");
  expect(path()).toBe("/day-plan");
});

it("leaves a card without its own page alone", async () => {
  await render({ home_titles_hidden: true, home_cards_clickable: true }, { to: undefined });
  expect(container.querySelector("a")).toBeNull();
  await click("p");
  expect(path()).toBe("/");
});

it("does not open while text in the card is selected", async () => {
  await render({ home_cards_clickable: true });
  const range = document.createRange();
  range.selectNodeContents(container.querySelector("p"));
  window.getSelection().addRange(range);
  await click("p");
  expect(path()).toBe("/");
  window.getSelection().removeAllRanges();
  await click("p");
  expect(path()).toBe("/day-plan");
});
