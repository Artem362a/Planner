import { useId, useRef } from "react";
import { addKeywords } from "../../utils/keywords";

/**
 * Список слов с полем для новых: через запятую, Enter добавляет.
 * draft — набранный, но ещё не добавленный текст; при сохранении его учитывает родитель.
 */
export default function KeywordsField({ label, hint, placeholder, words, draft, onWordsChange, onDraftChange, onError }) {
  const id = useId();
  const inputRef = useRef(null);

  const addDraft = () => {
    const { words: next, error } = addKeywords(words, draft);
    onError(error ?? "");
    if (error) return;
    onWordsChange(next);
    onDraftChange("");
  };

  const remove = (word, item) => {
    // Кнопка исчезнет вместе со словом — фокус переходит на соседнюю.
    const neighbour = item.nextElementSibling ?? item.previousElementSibling;
    (neighbour?.querySelector("button") ?? inputRef.current).focus();
    onWordsChange(words.filter((other) => other !== word));
  };

  return (
    <div className="keywords-field">
      <label htmlFor={id}>{label}</label>
      {words.length > 0 && (
        <ul className="keywords-list">
          {words.map((word) => (
            <li key={word}>
              <span>{word}</span>
              <button
                type="button"
                aria-label={`Удалить слово ${word}`}
                onClick={(e) => remove(word, e.currentTarget.closest("li"))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={inputRef}
        id={id}
        type="text"
        value={draft}
        placeholder={placeholder}
        aria-describedby={`${id}-hint`}
        onChange={(e) => onDraftChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault(); // не отправляем форму вокруг поля
          addDraft();
        }}
      />
      <small id={`${id}-hint`}>{hint}</small>
    </div>
  );
}
