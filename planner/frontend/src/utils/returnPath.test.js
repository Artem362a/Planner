import { expect, it } from "vitest";
import { safeReturnPath } from "./returnPath";

it.each([
  null,
  "",
  "//evil.example",
  "https://evil.example/",
  "/\\evil.example",
  "/\\/evil.example/x",
  "/\t/evil.example",
  "/\n/evil.example",
  "/.//evil.example",
  "javascript:alert(1)",
  "http://[",
])("falls back to the home page for %j", (value) => {
  expect(safeReturnPath(value)).toBe("/");
});

it("keeps an internal path with its query and hash", () => {
  expect(safeReturnPath("/oauth/consent?request=a%2Fb&x=1#top")).toBe("/oauth/consent?request=a%2Fb&x=1#top");
});
