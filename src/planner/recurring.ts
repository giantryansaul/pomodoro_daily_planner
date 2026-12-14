import { FOCUS_SESSION_MINUTES } from "./placement";
import type { RecurringTemplateKind } from "../types";
import type { RecurringItemTimed } from "./types";
import { durationMinutesFromRange, formatMinutesToHhmm, parseHhmmToMinutes } from "./time";

export function clampRecurringPomosForUi(n: number | null | undefined): number {
  if (n == null || Number.isNaN(n)) return 1;
  return Math.min(5, Math.max(1, Math.round(n)));
}

export function deriveTaskPomosFromSnapshots(start: string | null, end: string | null): number {
  if (!start || !end) return 1;
  const span = durationMinutesFromRange(start, end);
  const n = Math.floor(span / FOCUS_SESSION_MINUTES);
  return n >= 1 ? clampRecurringPomosForUi(n) : 1;
}

export function recurringTaskEndFromStart(startHhmm: string, pomodoros: number): string {
  return formatMinutesToHhmm(parseHhmmToMinutes(startHhmm) + pomodoros * FOCUS_SESSION_MINUTES);
}

export function normalizeRecurring(items: Array<{
  id: string;
  recurringTemplateId: string;
  titleSnapshot: string;
  startTimeSnapshotHhmm: string | null;
  endTimeSnapshotHhmm: string | null;
  isCompleted: boolean;
  sortOrder: number;
  kind?: RecurringTemplateKind;
  estimatedPomodoros?: number | null;
}>): RecurringItemTimed[] {
  return items.map((item) => {
    const kind = item.kind === "calendar_event" ? "calendar_event" : "task";
    if (kind === "calendar_event") {
      return { ...item, kind, estimatedPomodoros: null };
    }
    const ep =
      item.estimatedPomodoros != null && item.estimatedPomodoros >= 1
        ? clampRecurringPomosForUi(item.estimatedPomodoros)
        : deriveTaskPomosFromSnapshots(item.startTimeSnapshotHhmm, item.endTimeSnapshotHhmm);
    return { ...item, kind, estimatedPomodoros: ep };
  });
}
