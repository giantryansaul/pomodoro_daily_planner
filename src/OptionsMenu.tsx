import { CalendarPlus, ChevronUp, RotateCcw, Settings, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CalendarImportNotice } from "./hooks/useCalendarImport";
import { PLANNER_DATE_ISO, TIME_OPTIONS } from "./planner/constants";
import { formatSelectTime } from "./planner/time";
import { THEMES, type ThemeId } from "./theme";

type OptionsMenuProps = {
  dayStartTime: string;
  dayEndTime: string;
  dayEndOptions: readonly string[];
  onDayStartTimeChange: (time: string) => void;
  onDayEndTimeChange: (time: string) => void;
  theme: ThemeId;
  onThemeChange: (theme: ThemeId) => void;
  onResetDay: () => void;
  onClearDay: () => void;
  /** Status line for the last import, e.g. "Imported Nov 29, 9:02 AM · 6 events today"; null hides it. */
  importStatus: string | null;
  onImportFile: (file: File) => void;
  onRemoveImported: () => void;
  importNotice: CalendarImportNotice | null;
  onDismissImportNotice: () => void;
};

/** Day settings and theme, tucked behind a button pinned to the bottom-right of the window. */
export function OptionsMenu({
  dayStartTime,
  dayEndTime,
  dayEndOptions,
  onDayStartTimeChange,
  onDayEndTimeChange,
  theme,
  onThemeChange,
  onResetDay,
  onClearDay,
  importStatus,
  onImportFile,
  onRemoveImported,
  importNotice,
  onDismissImportNotice,
}: OptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const runAndClose = (action: () => void) => {
    action();
    setOpen(false);
  };

  return (
    <div className="options-menu" ref={rootRef}>
      {open && (
        <div className="options-menu-panel" id="options-menu-panel" role="group" aria-label="Options">
          <label className="options-menu-field">
            <span>Day start</span>
            <select value={dayStartTime} onChange={(event) => onDayStartTimeChange(event.target.value)}>
              {TIME_OPTIONS.map((time) => (
                <option key={time} value={time}>{formatSelectTime(PLANNER_DATE_ISO, time)}</option>
              ))}
            </select>
          </label>
          <label className="options-menu-field">
            <span>Day end</span>
            <select value={dayEndTime} onChange={(event) => onDayEndTimeChange(event.target.value)}>
              {dayEndOptions.map((time) => (
                <option key={time} value={time}>{formatSelectTime(PLANNER_DATE_ISO, time)}</option>
              ))}
            </select>
          </label>

          <hr className="options-menu-divider" />

          <fieldset className="options-menu-themes">
            <legend>Theme</legend>
            {THEMES.map((option) => (
              <label key={option.id} className="options-menu-theme">
                <input
                  type="radio"
                  name="theme"
                  value={option.id}
                  checked={theme === option.id}
                  onChange={() => onThemeChange(option.id)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </fieldset>

          <hr className="options-menu-divider" />

          <div className="options-menu-actions">
            <button type="button" onClick={() => runAndClose(onResetDay)}>
              <RotateCcw size={16} aria-hidden="true" />
              <span>Reset day</span>
            </button>
            <button type="button" onClick={() => runAndClose(onClearDay)}>
              <Trash2 size={16} aria-hidden="true" />
              <span>Clear day</span>
            </button>
          </div>

          <hr className="options-menu-divider" />

          <div className="options-menu-import">
            <input
              ref={fileInputRef}
              type="file"
              accept=".ics,.zip,text/calendar,application/zip"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                // Cleared so choosing the same file again still fires a change.
                event.target.value = "";
                if (file) runAndClose(() => onImportFile(file));
              }}
            />
            <button type="button" onClick={() => fileInputRef.current?.click()}>
              <CalendarPlus size={16} aria-hidden="true" />
              <span>Import calendar…</span>
            </button>
            {importStatus && (
              <>
                <p className="options-menu-import-status">{importStatus}</p>
                <button type="button" className="options-menu-link" onClick={() => runAndClose(onRemoveImported)}>
                  Remove imported events
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {importNotice && (
        <div
          className={`options-menu-notice${importNotice.tone === "info" ? " is-info" : ""}`}
          role={importNotice.tone === "info" ? "status" : "alert"}
        >
          <span>{importNotice.text}</span>
          <button type="button" className="options-menu-notice-dismiss" aria-label="Dismiss" onClick={onDismissImportNotice}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      <button
        type="button"
        ref={toggleRef}
        className="options-menu-toggle"
        aria-expanded={open}
        aria-controls="options-menu-panel"
        onClick={() => setOpen((current) => !current)}
      >
        <Settings size={16} aria-hidden="true" />
        <span>Options</span>
        <ChevronUp className="options-menu-chevron" size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
