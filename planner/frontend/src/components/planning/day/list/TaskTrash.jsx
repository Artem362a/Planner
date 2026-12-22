/** Корзина внизу экрана, видна только во время перетаскивания. */
export default function TaskTrash({ drag }) {
  return (
    <div
      className={`day-task-trash${drag.isTrashActive ? " day-task-trash--active" : ""}`}
      onDragEnter={drag.onTrashDragOver}
      onDragOver={drag.onTrashDragOver}
      onDragLeave={drag.onTrashDragLeave}
      onDrop={drag.onTrashDrop}
      role="button"
      aria-label="Удалить перетаскиваемые задачи"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 6h18M9 6V4h6v2m-9 0 1 15h10l1-15M10 10v7m4-7v7" />
      </svg>
      <span>
        Перетащите сюда, чтобы удалить
      </span>
    </div>
  );
}
