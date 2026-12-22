/** Сообщение об ошибке с одной кнопкой: «Повторить» или закрыть. */
export default function ErrorNotice({ message, onRetry, onClose }) {
  if (!message) return null;
  return (
    <div className="day-task-bulk-error" role="alert">
      <span>{message}</span>
      {onRetry ? (
        <button type="button" onClick={onRetry}>Повторить</button>
      ) : (
        <button type="button" onClick={onClose} aria-label="Закрыть">×</button>
      )}
    </div>
  );
}
