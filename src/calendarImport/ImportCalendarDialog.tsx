import type { CalendarImportDialogPatch, CalendarImportDialogState } from "../hooks/useCalendarImport";

export type ImportCalendarDialogProps = {
  dialog: CalendarImportDialogState;
  onChange: (patch: CalendarImportDialogPatch) => void;
  onCancel: () => void;
  onConfirm: () => void;
};

/** Picks which calendars of an export to import, whether to include free events, and (if needed) the user's email. */
export function ImportCalendarDialog({ dialog, onChange, onCancel, onConfirm }: ImportCalendarDialogProps) {
  const { sources, picks, includeFree, needsEmail, ownerEmail } = dialog;
  return (
    <div className="calendar-slot-modal-overlay" role="presentation" onClick={onCancel}>
      <div
        className="calendar-slot-modal panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-calendar-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h4 id="import-calendar-title">Import calendar</h4>
        {sources.length > 1 && (
          <fieldset className="import-calendar-list">
            <legend>Calendars</legend>
            {sources.map((source) => (
              <label key={source.key} className="import-calendar-check">
                <input
                  type="checkbox"
                  checked={picks[source.key] ?? false}
                  onChange={(e) => onChange({ picks: { ...picks, [source.key]: e.target.checked } })}
                />
                <span>{source.name}</span>
              </label>
            ))}
          </fieldset>
        )}
        <label className="import-calendar-check">
          <input
            type="checkbox"
            checked={includeFree}
            onChange={(e) => onChange({ includeFree: e.target.checked })}
          />
          <span>Include events marked free</span>
        </label>
        {needsEmail && (
          <div className="calendar-slot-modal-field">
            <label htmlFor="import-calendar-email">Your Google email (optional)</label>
            <input
              id="import-calendar-email"
              type="email"
              value={ownerEmail}
              onChange={(e) => onChange({ ownerEmail: e.target.value })}
              placeholder="you@example.com"
              autoComplete="email"
              aria-describedby="import-calendar-email-hint"
            />
            <small id="import-calendar-email-hint" className="import-calendar-hint">
              Used to skip meetings you declined.
            </small>
          </div>
        )}
        <div className="calendar-slot-modal-actions">
          <button type="button" className="calendar-slot-modal-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} autoFocus>
            Import
          </button>
        </div>
      </div>
    </div>
  );
}
