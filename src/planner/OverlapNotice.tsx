import { CalendarClock, TriangleAlert, Undo2 } from "lucide-react";
import type { TimelineConflict } from "./calendar";
import { calendarItemDomId } from "./DayCalendar";
import type { FocusSessionMove, OverlappingTask } from "./overlaps";
import { formatTime } from "./time";

type OverlapNoticeProps = {
  tasks: OverlappingTask[];
  /** Items that end before they start: nothing to move or remove, so they are only named. */
  broken: TimelineConflict[];
  onMove: (moves: FocusSessionMove[]) => void;
  onRemoveFromCalendar: (taskId: string) => void;
};

function scrollToCalendarItem(itemId: string): void {
  const element = document.getElementById(calendarItemDomId(itemId));
  element?.scrollIntoView({ behavior: "smooth", block: "center" });
}

const listOfNames = new Intl.ListFormat("en", { type: "conjunction" });

function moveLabel(moves: FocusSessionMove[]): string {
  const what = moves.length > 1 ? ` ${moves.length} pomodoros` : "";
  return `${what} to ${formatTime(moves[0].startTimeIso)}`;
}

/** Says which tasks overlap and offers one-click ways out. Nothing moves until the person picks one. */
export function OverlapNotice({ tasks, broken, onMove, onRemoveFromCalendar }: OverlapNoticeProps) {
  if (tasks.length === 0 && broken.length === 0) return null;
  return (
    <div className="overlap-notice" role="alert">
      <p className="overlap-notice-title">
        <TriangleAlert size={16} aria-hidden="true" />
        {tasks.length > 0 ? "Overlapping tasks" : "Check these times"}
      </p>
      <ul className="overlap-notice-list">
        {tasks.map(({ key, label, itemId, overlapsWith, moves, removableTaskId }) => (
          <li key={key}>
            <span className="overlap-notice-text">
              <button type="button" className="overlap-notice-jump" title="Show on calendar" onClick={() => scrollToCalendarItem(itemId)}>
                {label}
              </button>
              {overlapsWith.length > 0 ? ` overlaps ${listOfNames.format(overlapsWith)}` : " has pomodoros that overlap each other"}
            </span>
            <span className="overlap-notice-fixes">
              {moves.length > 0 && (
                <button type="button" aria-label={`Move ${label}${moveLabel(moves)}`} onClick={() => onMove(moves)}>
                  <CalendarClock size={14} aria-hidden="true" />
                  {`Move${moveLabel(moves)}`}
                </button>
              )}
              {removableTaskId && (
                <button
                  type="button"
                  aria-label={`Remove ${label} from calendar`}
                  title="Stays in Today's Tasks"
                  onClick={() => onRemoveFromCalendar(removableTaskId)}
                >
                  <Undo2 size={14} aria-hidden="true" />
                  Remove from calendar
                </button>
              )}
            </span>
          </li>
        ))}
        {broken.map(({ item }) => (
          <li key={item.id}>
            <span className="overlap-notice-text">
              <button type="button" className="overlap-notice-jump" title="Show on calendar" onClick={() => scrollToCalendarItem(item.id)}>
                {item.block.label}
              </button>
              {` has no duration (${formatTime(item.block.startTimeIso)})`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
