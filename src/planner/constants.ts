/** The local calendar day (YYYY-MM-DD) of `date`; `toISOString` would give the UTC day, which is tomorrow on US evenings. */
export function localDateIso(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

/**
 * Calendar day string (YYYY-MM-DD) for planner UI and `dayStore` calls.
 * Evaluated once at module load (same semantics as the legacy `today` const); not suitable for multi-day navigation without refactor.
 */
export const PLANNER_DATE_ISO = localDateIso(new Date());

export const DEFAULT_DAY_START_TIME = "07:00";
export const DEFAULT_DAY_END_TIME = "19:00";
export const DEFAULT_RECURRING_START_TIME = "07:00";
export const DEFAULT_RECURRING_CALENDAR_START_TIME = "12:00";
export const DEFAULT_RECURRING_CALENDAR_END_TIME = "12:30";

export const HOUR_HEIGHT_PX = 96;
/** Vertical breathing room between stacked calendar blocks (px), converted using grid height. */
export const CALENDAR_VERTICAL_GAP_PX = 5;

export const TIME_OPTIONS = Array.from({ length: 48 }, (_, index) => {
  const hours = Math.floor(index / 2);
  const minutes = index % 2 === 0 ? "00" : "30";
  return `${String(hours).padStart(2, "0")}:${minutes}`;
});

export const POMODORO_OPTIONS = [1, 2, 3, 4, 5] as const;
export const MIN_POMODORO = Math.min(...POMODORO_OPTIONS);
export const MAX_POMODORO = Math.max(...POMODORO_OPTIONS);

export const MIN_EVENT_DURATION_MIN = 30;
export const MAX_EVENT_DURATION_MIN = 600;
