import { formatSelectTimePlanner } from "./time";
import { POMODORO_OPTIONS } from "./constants";

export type CalendarSlotTaskDraft = { startHhmm: string; title: string; estimatedPomodoros: number };

export type CalendarSlotTaskModalProps = {
  draft: CalendarSlotTaskDraft;
  onChange: (patch: Partial<CalendarSlotTaskDraft>) => void;
  onCancel: () => void;
  onSubmit: () => void;
};

export function CalendarSlotTaskModal({ draft, onChange, onCancel, onSubmit }: CalendarSlotTaskModalProps) {
  return (
    <div
      className="calendar-slot-modal-overlay"
      role="presentation"
      onClick={onCancel}
    >
      <div
        className="calendar-slot-modal panel"
        role="dialog"
        aria-modal="true"
        aria-label="Add task"
        onClick={(e) => e.stopPropagation()}
      >
        <h4>New task</h4>
        <label className="calendar-slot-modal-field">
          <span>Title</span>
          <input
            value={draft.title}
            onChange={(e) => onChange({ title: e.target.value })}
            placeholder="Task title"
            autoFocus
          />
        </label>
        <label className="calendar-slot-modal-field">
          <span>Pomodoros</span>
          <select
            value={draft.estimatedPomodoros}
            onChange={(e) => onChange({ estimatedPomodoros: Number(e.target.value) })}
            aria-label="Estimated pomodoros"
          >
            {POMODORO_OPTIONS.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </label>
        <p className="muted">Starts at {formatSelectTimePlanner(draft.startHhmm)}. Pomodoros that would overlap something on the calendar land after it.</p>
        <div className="calendar-slot-modal-actions">
          <button type="button" className="calendar-slot-modal-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" onClick={() => void onSubmit()}>
            Add task
          </button>
        </div>
      </div>
    </div>
  );
}
