import { Apple, Minus, Plus } from "lucide-react";

export type PomodoroAdjustButtonsProps = {
  disableAdd: boolean;
  disableRemove: boolean;
  onAdd: () => void | Promise<void>;
  onRemove: () => void | Promise<void>;
  addAriaLabel?: string;
  removeAriaLabel?: string;
  addTitle?: string;
  removeTitle?: string;
};

export function PomodoroAdjustButtons({
  disableAdd,
  disableRemove,
  onAdd,
  onRemove,
  addAriaLabel = "Add pomodoro",
  removeAriaLabel = "Remove pomodoro",
  addTitle = "Add pomodoro",
  removeTitle = "Remove pomodoro",
}: PomodoroAdjustButtonsProps) {
  return (
    <div className="timeline-task-pomodoro-row">
      <button
        type="button"
        disabled={disableAdd}
        onClick={() => void onAdd()}
        aria-label={addAriaLabel}
        title={addTitle}
      >
        <Plus size={14} aria-hidden="true" />
        <Apple size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        disabled={disableRemove}
        onClick={() => void onRemove()}
        aria-label={removeAriaLabel}
        title={removeTitle}
      >
        <Minus size={14} aria-hidden="true" />
        <Apple size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

