const MAX_KEYWORDS = 100;
const MAX_KEYWORD_LENGTH = 100;

const sameKey = (word) => word.toLowerCase().replaceAll("ё", "е");

/** Слова категории вместе с добавленными: { words } или { error }. */
export function mergeKeywords(words, added) {
  const result = [...words];
  const seen = new Set(words.map(sameKey));
  for (const part of added) {
    const word = part.trim().replace(/\s+/g, " ");
    if (!word || seen.has(sameKey(word))) continue;
    if ([...word].length > MAX_KEYWORD_LENGTH) {
      return { error: `Слово не должно быть длиннее ${MAX_KEYWORD_LENGTH} символов` };
    }
    seen.add(sameKey(word));
    result.push(word);
  }
  if (result.length > MAX_KEYWORDS) {
    return { error: `У категории может быть не больше ${MAX_KEYWORDS} слов` };
  }
  return { words: result };
}

/** То же для слов, набранных через запятую. */
export const addKeywords = (words, text) => mergeKeywords(words, text.split(","));
