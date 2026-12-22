import { useCallback, useEffect, useRef, useState } from "react";
import { fetchDayNote, saveDayNote } from "../../../api/tasks";
import ErrorNotice from "./ErrorNotice";

const SAVE_DELAY_MS = 800;

// Тексты, которые сервер ещё не подтвердил. Живут вне компонента: сохранение
// дня, с которого уже ушли, продолжается, а при возврате нельзя показать старый
// текст. Токен в ключе — чтобы черновик не достался другому аккаунту.
const unsavedNotes = new Map();
const noteKey = (day) => `${localStorage.getItem("access_token")}:${day}`;

function saveNote(day, text) {
  const key = noteKey(day);
  const previous = unsavedNotes.get(key)?.request ?? Promise.resolve();
  const note = { text };
  note.request = previous
    .catch(() => {})
    .then(() => saveDayNote(day, text))
    .then(() => {
      if (unsavedNotes.get(key) === note) unsavedNotes.delete(key);
    });
  note.request.catch(console.error);
  unsavedNotes.set(key, note);
  return note.request;
}

async function loadNote(day) {
  const unsaved = unsavedNotes.get(noteKey(day));
  if (unsaved) {
    try {
      await unsaved.request;
    } catch {
      return { text: unsaved.text, saveFailed: true };
    }
  }
  const data = await fetchDayNote(day);
  return { text: data.text || "", saveFailed: false };
}

/** Заметка одного дня; для другого дня нужен другой экземпляр (key={day}). */
export default function DayNotes({ day, disabled }) {
  const [text, setText] = useState("");
  const [status, setStatus] = useState("loading"); // loading | ready | failed
  const [saveFailed, setSaveFailed] = useState(false);
  const activeRef = useRef(false);
  const pendingRef = useRef(null); // { text, timer }
  const lastSaveRef = useRef(null);

  const load = useCallback(() => {
    loadNote(day)
      .then((note) => {
        if (!activeRef.current) return;
        setText(note.text);
        setSaveFailed(note.saveFailed);
        setStatus("ready");
      })
      .catch((error) => {
        console.error(error);
        if (activeRef.current) setStatus("failed");
      });
  }, [day]);

  useEffect(() => {
    activeRef.current = true;
    load();
    return () => {
      activeRef.current = false;
      const pending = pendingRef.current;
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingRef.current = null;
      saveNote(day, pending.text).catch(() => {});
    };
  }, [day, load]);

  const save = (value) => {
    pendingRef.current = null;
    const request = saveNote(day, value);
    lastSaveRef.current = request;
    const finish = (failed) => {
      if (activeRef.current && lastSaveRef.current === request) setSaveFailed(failed);
    };
    request.then(() => finish(false), () => finish(true));
  };

  const handleChange = (event) => {
    const value = event.target.value;
    setText(value);
    if (pendingRef.current) clearTimeout(pendingRef.current.timer);
    pendingRef.current = {
      text: value,
      timer: setTimeout(() => save(value), SAVE_DELAY_MS),
    };
  };

  const retryLoad = () => {
    setStatus("loading");
    load();
  };

  const retrySave = () => {
    if (pendingRef.current) clearTimeout(pendingRef.current.timer);
    save(text);
  };

  return (
    <section className="day-side-section">
      <div className="day-side-title-row">
        <h3>Заметки дня</h3>
      </div>

      {status === "failed" && (
        <ErrorNotice message="Не удалось загрузить заметку." onRetry={retryLoad} />
      )}
      {saveFailed && (
        <ErrorNotice message="Не удалось сохранить заметку." onRetry={retrySave} />
      )}

      <textarea
        value={text}
        disabled={disabled || status !== "ready"}
        onChange={handleChange}
        placeholder="Мысли, итоги, важные детали..."
      />
    </section>
  );
}
