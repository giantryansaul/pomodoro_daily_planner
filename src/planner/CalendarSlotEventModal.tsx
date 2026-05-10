import { clampEventEndTime, eventEndTimeOptions, formatEndOptionLabelPlanner, formatSelectTimePlanner } from "./time";
import { TIME_OPTIONS } from "./constants";

export type CalendarSlotEventDraft = { title: string; startHhmm: string; endHhmm: string };

export type CalendarSlotEventModalProps = {
  draft: CalendarSlotEventDraft;
  onChange: (patch: Partial<CalendarSlotEventDraft>) => void;
  onCancel: () => void;
  onSubmit: () => void;
};

export function CalendarSlotEventModal({ draft, onChange, onCancel, onSubmit }: CalendarSlotEventModalProps) {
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
        aria-label="Add calendar event"
        onClick={(e) => e.stopPropagation()}
      >
        <h4>New event</h4>
        <label className="calendar-slot-modal-field">
          <span>Title</span>
          <input
            value={draft.title}
            onChange={(e) => onChange({ title: e.target.value })}
            placeholder="Meeting title"
            autoFocus
          />
        </label>
        <div className="calendar-slot-modal-times">
          <label>
            <span>Start</span>
            <select
              value={draft.startHhmm}
              onChange={(e) => {
                const startHhmm = e.target.value;
                onChange({
                  startHhmm,
                  endHhmm: clampEventEndTime(startHhmm, draft.endHhmm),
                });
              }}
              aria-label="Event start"
            >
              {TIME_OPTIONS.map((time) => (
                <option key={time} value={time}>{formatSelectTimePlanner(time)}</option>
              ))}
            </select>
          </label>
          <label>
            <span>End</span>
            <select
              value={
                eventEndTimeOptions(draft.startHhmm).includes(draft.endHhmm)
                  ? draft.endHhmm
                  : clampEventEndTime(draft.startHhmm, draft.endHhmm)
              }
              onChange={(e) =>
                onChange({
                  endHhmm: clampEventEndTime(draft.startHhmm, e.target.value),
                })
              }
              aria-label="Event end"
            >
              {eventEndTimeOptions(draft.startHhmm).map((time) => (
                <option key={time} value={time}>{formatEndOptionLabelPlanner(draft.startHhmm, time)}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="calendar-slot-modal-actions">
          <button type="button" className="calendar-slot-modal-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" onClick={() => void onSubmit()}>
            Save event
          </button>
        </div>
      </div>
    </div>
  );
}
