import { addDaysIso } from "../planner/constants";
import type { CalendarSource } from "./types";

/** An import covers today plus the next 6 days. */
export const IMPORT_WINDOW_DAYS = 7;

export const CALENDAR_FILE_ERROR_MESSAGE =
  "That file isn't a calendar export. In Google Calendar, use Settings › Import & export › Export.";
export const NO_EVENTS_IN_WINDOW_MESSAGE = "No timed events found for the next 7 days.";

/** The local day keys an import covers, starting at `todayIso`. */
export function importWindowDates(todayIso: string): string[] {
  return Array.from({ length: IMPORT_WINDOW_DAYS }, (_, offset) => addDaysIso(todayIso, offset));
}

/**
 * Each calendar's remembered pick; calendars never seen before start ticked. The only calendar in a file
 * is always ticked, because the dialog shows no checklist to change it.
 */
export function defaultCalendarPicks(
  sources: CalendarSource[],
  rememberedPicks: Record<string, boolean>,
): Record<string, boolean> {
  if (sources.length === 1) return { [sources[0].key]: true };
  return Object.fromEntries(sources.map((source) => [source.key, rememberedPicks[source.key] ?? true]));
}

/**
 * True when a ticked calendar doesn't carry its owner's email and none is remembered, so declined
 * meetings can only be detected if the user gives their email.
 */
export function needsOwnerEmail(
  sources: CalendarSource[],
  picks: Record<string, boolean>,
  rememberedEmail: string | null,
): boolean {
  if (rememberedEmail) return false;
  return sources.some((source) => picks[source.key] && source.ownerEmail === null);
}

/** For example "Imported Nov 29, 9:02 AM · 6 events today". */
export function formatImportStatus(lastImportedAt: string, todayCount: number, locale?: string): string {
  const at = new Date(lastImportedAt);
  const day = at.toLocaleDateString(locale, { month: "short", day: "numeric" });
  const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  return `Imported ${day}, ${time} · ${todayCount} ${todayCount === 1 ? "event" : "events"} today`;
}
