import type { TimelineConflict } from "./calendar";
import { calendarItemDomId } from "./DayCalendar";
import { formatTime } from "./time";

type ConflictBannerProps = {
  conflicts: TimelineConflict[];
};

function scrollToCalendarItem(itemId: string): void {
  const element = document.getElementById(calendarItemDomId(itemId));
  element?.scrollIntoView({ behavior: "smooth", block: "center" });
  element?.focus?.({ preventScroll: true });
}

function describeConflict({ item, other }: TimelineConflict): string {
  const at = formatTime(item.block.startTimeIso);
  return other
    ? `${item.block.label} overlaps ${other.block.label} (${at})`
    : `${item.block.label} has no duration (${at})`;
}

/** Names each timeline conflict and scrolls to it on click. Clashes are shown, never fixed automatically. */
export function ConflictBanner({ conflicts }: ConflictBannerProps) {
  if (conflicts.length === 0) return null;
  return (
    <div className="conflict-banner" role="alert">
      <div className="conflict-banner-body">
        <span>
          {conflicts.length} timeline conflict{conflicts.length === 1 ? "" : "s"} detected:
        </span>
        <ul className="conflict-banner-list">
          {conflicts.map((conflict) => (
            <li key={`${conflict.item.id}:${conflict.other?.id ?? "self"}`}>
              <button type="button" className="conflict-banner-jump" onClick={() => scrollToCalendarItem(conflict.item.id)}>
                {describeConflict(conflict)}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
