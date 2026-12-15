import type { TimerCardProps } from "./types";

export function TimerCard({
  title,
  ariaLabel,
  variant,
  timeText,
  labelText,
  stateText,
  helperText,
  progressPercent,
  progressDanger = false,
  actions,
}: TimerCardProps) {
  const hasProgress = typeof progressPercent === "number";

  return (
    <div className={`panel timer-card timer-card-${variant}`} role="group" aria-label={ariaLabel}>
      <h3>{title}</h3>
      {labelText && <p className="timer-card-label"><strong>{labelText}</strong></p>}
      <p className="timer-card-time">{timeText}</p>
      {hasProgress && (
        <div className="progress-track" aria-label="Timer progress">
          <div
            className={`progress-fill${progressDanger ? " danger" : ""}`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      )}
      {stateText && <p className="muted">{stateText}</p>}
      <div className="row">{actions}</div>
      {helperText && <p className="muted">{helperText}</p>}
    </div>
  );
}
