import { expect, it } from "vitest";
import { addKeywords } from "./keywords";

it("cleans the typed words and skips the ones already there", () => {
  expect(addKeywords(["Зачёт"], " ТЗИ ,, базы   данных, зачет, тзи,")).toEqual({
    words: ["Зачёт", "ТЗИ", "базы данных"],
  });
  expect(addKeywords(["a"], " ")).toEqual({ words: ["a"] });
});

it("limits the length and the number of words", () => {
  const many = Array.from({ length: 100 }, (_, i) => `слово${i}`);
  expect(addKeywords([], many.join(",")).words).toHaveLength(100);
  expect(addKeywords(many, "ещё")).toEqual({ error: "У категории может быть не больше 100 слов" });
  expect(addKeywords([], "я".repeat(100)).words).toHaveLength(1);
  expect(addKeywords([], "я".repeat(101))).toEqual({ error: "Слово не должно быть длиннее 100 символов" });
});
