const MIN_STEM_LENGTH = 4;

const words = (text) => (text || "").toLowerCase().replaceAll("ё", "е").match(/[\p{L}\p{N}]+/gu) || [];

/** Без падежного окончания: «учёбу» и «учёба» — одно слово. Короткие слова не трогаем. */
const stem = (word) => {
  const cut = word.replace(/[аеиоуыэюяйь]+$/, "");
  return cut.length >= MIN_STEM_LENGTH ? cut : word;
};

/** Ключ категории, чьё название есть в названии задачи; из нескольких — самое длинное. */
export function findCategoryInTitle(title, categories) {
  const titleStems = words(title).map(stem);
  let found = null;
  let foundLength = 0;
  for (const [key, category] of Object.entries(categories)) {
    if (key === "other") continue; // «Другое» — слово, а не тема задачи
    const name = words(category.title).map(stem);
    const length = name.join("").length;
    if (length <= foundLength) continue;
    if (titleStems.some((_, start) => name.every((word, i) => titleStems[start + i] === word))) {
      found = key;
      foundLength = length;
    }
  }
  return found;
}

// Окончания одного слова в разных падежах. Слова совпадают, если после общей
// основы у обоих стоят окончания из одной строки: «лаб-у» и «лаб-а».
const HARD = " а у ы е ой ою ом ов ам ами ах";
const ENDINGS = [
  HARD, // конспект, лаба
  [`${HARD} и ей ею`, /[гкхжчшщ]$/], // физика, урок, задача
  [`${HARD} ей ею ев`, /ц$/], // месяц
  "о а у е ом ам ами ах", // право
  "й ь я ю е и ем ей ею ев ью ям ями ях", // история, тетрадь, чтение
  "ья ьи ье ью ьей ьею ей ьям ьями ьях", // статья
  "ый ой ая ое ые ого ому ым ом ых ыми ую ою", // операционный
  "ий ой ая яя ое ее ие ого его ому ему им ом ем их ими ую юю ой ей ою ею", // английский
].map((row) => {
  const [endings, stemEnd] = [row].flat();
  return { endings: new Set(endings.split(" ")), stemEnd };
});
const MIN_INFLECTED_STEM = 3;

function isSameWord(a, b) {
  if (a === b) return true;
  let common = 0;
  while (common < a.length && a[common] === b[common]) common++;
  for (let cut = common; cut >= MIN_INFLECTED_STEM; cut--) {
    const [endA, endB] = [a.slice(cut), b.slice(cut)];
    const fits = ({ endings, stemEnd }) =>
      endings.has(endA) && endings.has(endB) && (!stemEnd || stemEnd.test(a.slice(0, cut)));
    if (ENDINGS.some(fits)) return true;
  }
  return false;
}

/** «C++» и «C#» — отдельные слова, а не предлог «с»; у длинных слов + и # отбрасываются. */
const tokens = (text) => (text || "").match(/[\p{L}\p{N}]{1,2}(?:\+\+|#)|[\p{L}\p{N}]+/gu) || [];

/** Русская «С» в «С++» и «С#» — та же латинская. */
const normalize = (token) => token.toLowerCase().replaceAll("ё", "е").replace(/^с(?=[+#])/, "c");

/** Короткие слова, слова с цифрами, + или # и сокращения («ТЗИ», «БезОС») не склоняются. */
const isExactWord = (word) => word.length <= 3 || /[\p{N}+#]/u.test(word) || /^.+\p{Lu}/u.test(word);

const keywordMatchers = (keyword) =>
  tokens(keyword).map((source) => {
    const word = normalize(source);
    return { word, matches: isExactWord(source) ? (other) => other === word : (other) => isSameWord(word, other) };
  });

/** Ключ категории, чьё слово есть в названии задачи; из нескольких — самое длинное. */
function findCategoryByKeywords(title, categories) {
  const titleWords = tokens(title).map(normalize);
  let found = null;
  let foundLength = 0;
  for (const [key, category] of Object.entries(categories)) {
    for (const keyword of category.keywords ?? []) {
      const parts = keywordMatchers(keyword);
      const length = parts.reduce((sum, { word }) => sum + word.length, 0);
      if (length <= foundLength) continue;
      const isInTitle = titleWords.some((_, start) =>
        parts.every(({ matches }, i) => start + i < titleWords.length && matches(titleWords[start + i]))
      );
      if (isInTitle) {
        found = key;
        foundLength = length;
      }
    }
  }
  return found;
}

/** Категория для новой задачи: сначала по названию категории, потом по её словам. */
export const guessCategory = (title, categories) =>
  findCategoryInTitle(title, categories) ?? findCategoryByKeywords(title, categories);
