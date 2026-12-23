import { clockAndDayOffsetToMinutes, formatPlanTime } from "../../../../utils/time";
import ModalDialog from "../../../ModalDialog";
import { fixedStartMinutes } from "../planTimes";

export default function FixedTaskShiftModal({ shift, onConfirm, onCancel }) {
  return (
    <div className="task-modal-backdrop">
      <ModalDialog aria-labelledby="day-conflict-title" className="task-modal">
        <h3 id="day-conflict-title">Конфликт времени</h3>
        <p className="conflict-modal-text">
          Задача <strong>«{shift.task.title}»</strong> зафиксирована на{" "}
          <strong>{formatPlanTime(fixedStartMinutes(shift.task))}</strong>. Новая задача займёт это
          время, и начало зафиксированной задачи сдвинется на{" "}
          <strong>
            {formatPlanTime(clockAndDayOffsetToMinutes(shift.start, shift.dayOffset))}
          </strong>.
        </p>
        <div className="task-modal-buttons">
          <button type="button" className="primary-btn" onClick={onConfirm}>
            Добавить (сдвинет задачу)
          </button>
          <button type="button" className="secondary-btn" onClick={onCancel}>
            Отмена
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
