export type CompletionToggleProps = {
  completed: boolean;
  onSetCompleted: (next: boolean) => void | Promise<void>;
};

export function CompletionToggle({ completed, onSetCompleted }: CompletionToggleProps) {
  return (
    <div className="timeline-task-actions">
      {!completed ? (
        <button
          type="button"
          className="timeline-task-complete"
          onClick={() => void onSetCompleted(true)}
        >
          Complete
        </button>
      ) : (
        <button
          type="button"
          className="timeline-task-undo"
          onClick={() => void onSetCompleted(false)}
        >
          Undo
        </button>
      )}
    </div>
  );
}

