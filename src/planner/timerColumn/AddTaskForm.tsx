import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { MAX_POMODORO, MIN_POMODORO } from "../constants";
import { IconActionButton } from "../IconActionButton";

export type AddTaskFormProps = {
  onAdd: (title: string, pomodoros: number) => void;
};

export function AddTaskForm({ onAdd }: AddTaskFormProps) {
  const [title, setTitle] = useState("");
  const [pomodoros, setPomodoros] = useState(MIN_POMODORO);

  const submit = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    onAdd(trimmed, pomodoros);
    setTitle("");
    setPomodoros(MIN_POMODORO);
  };

  return (
    <form
      className="add-task-form"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <input
        className="add-task-title"
        type="text"
        aria-label="New task title"
        placeholder="Add a task"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <div className="add-task-stepper">
        <IconActionButton
          className="timeline-row-icon-btn"
          ariaLabel="Fewer pomodoros"
          disabled={pomodoros <= MIN_POMODORO}
          onPress={() => setPomodoros((n) => Math.max(MIN_POMODORO, n - 1))}
        >
          <Minus size={14} aria-hidden="true" />
        </IconActionButton>
        {/* Announced when More or Fewer changes it; the bare digit is hidden from screen readers. */}
        <span className="add-task-count" aria-live="polite">
          <span aria-hidden="true">{pomodoros}</span>
          <span className="visually-hidden">{`${pomodoros} pomodoros`}</span>
        </span>
        <IconActionButton
          className="timeline-row-icon-btn"
          ariaLabel="More pomodoros"
          disabled={pomodoros >= MAX_POMODORO}
          onPress={() => setPomodoros((n) => Math.min(MAX_POMODORO, n + 1))}
        >
          <Plus size={14} aria-hidden="true" />
        </IconActionButton>
      </div>
      <button type="submit" className="add-task-submit">Add</button>
    </form>
  );
}
