import { Link, useNavigate } from "react-router-dom";

// Всё, на что в карточке нажимают ради другого: нажатие сюда раздел не открывает.
const OWN_CLICK = "a, button, input, label, article, .task-modal-backdrop";

/**
 * Карточка главной. Настройки аккаунта убирают заголовок и заменяют кнопку
 * «Открыть» нажатием на пустое место; ссылка тогда остаётся только для клавиатуры.
 */
export default function HomeCard({ className, title, to, user, children }) {
  const navigate = useNavigate();
  const isUntitled = Boolean(user?.home_titles_hidden);
  const isClickable = Boolean(to && user?.home_cards_clickable);

  const link = to && (
    <Link
      to={to}
      className={"day-open-link" + (isClickable ? " day-open-link--keyboard" : "")}
      aria-label={`Открыть: ${title}`}
    >
      Открыть
    </Link>
  );
  const hasHeader = !isUntitled || (link && !isClickable);

  return (
    <section
      className={
        `card ${className}` +
        (isUntitled ? " card--untitled" : "") +
        (isClickable ? " card--clickable" : "")
      }
      aria-label={isUntitled ? title : undefined}
      onClick={
        isClickable
          ? (event) => {
              // Мышью выделили текст — это не нажатие на карточку.
              if (!window.getSelection().isCollapsed) return;
              if (!event.target.closest(OWN_CLICK)) navigate(to);
            }
          : undefined
      }
    >
      {hasHeader ? (
        <div className="card-header-row">
          {!isUntitled && <h2>{title}</h2>}
          {link}
        </div>
      ) : (
        link
      )}
      {children}
    </section>
  );
}
