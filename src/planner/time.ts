/**
 * Time formatting and HH:MM utilities for the planner.
 *
 * - **Date-aware** helpers take `dateIso` explicitly (`formatSelectTime`, `isoAtDateHhmm`, …).
 * - **Planner-day** helpers (`isoAtPlannerDayTime`, `formatSelectTimePlanner`, …) pin to `PLANNER_DATE_ISO` from `./constants` for the single-day UI.
 */
import {
  MAX_EVENT_DURATION_MIN,
  MIN_EVENT_DURATION_MIN,
  PLANNER_DATE_ISO,
  TIME_OPTIONS,
} from "./constants";

// --- Date-aware (pass `dateIso`) ---

export function parseHhmmToMinutes(time: string): number {
  const [hoursText, minutesText] = time.split(":");
  const hours = Number(hoursText);
  const minutes = Number(minutesText);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return 0;
  return hours * 60 + minutes;
}

export function formatMinutesToHhmm(totalMinutes: number): string {
  const wrappedMinutes = ((totalMinutes % 1440) + 1440) % 1440;
  const hours = Math.floor(wrappedMinutes / 60);
  const minutes = wrappedMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function durationMinutesFromRange(startTime: string, endTime: string): number {
  const startMinutes = parseHhmmToMinutes(startTime);
  const endMinutes = parseHhmmToMinutes(endTime);
  return endMinutes > startMinutes ? endMinutes - startMinutes : endMinutes + 1440 - startMinutes;
}

export function formatDurationHoursLabel(durationMinutes: number): string {
  if (durationMinutes <= 0) return "invalid range";
  const durationHours = durationMinutes / 60;
  const durationText = Number.isInteger(durationHours) ? `${durationHours}` : `${durationHours.toFixed(1)}`;
  const hourWord = durationHours === 1 ? "hour" : "hours";
  return `${durationText} ${hourWord}`;
}

export function formatSelectTime(dateIso: string, time: string): string {
  return new Date(`${dateIso}T${time}:00`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatEndOptionLabel(dateIso: string, startTime: string, optionTime: string): string {
  const durationMinutes = durationMinutesFromRange(startTime, optionTime);
  return `${formatSelectTime(dateIso, optionTime)} (+${formatDurationHoursLabel(durationMinutes)})`;
}

export function eventEndTimeOptions(startTime: string): string[] {
  const startM = parseHhmmToMinutes(startTime);
  return TIME_OPTIONS.filter((endTime) => {
    const endM = parseHhmmToMinutes(endTime);
    if (endM <= startM) return false;
    const dur = endM - startM;
    return dur >= MIN_EVENT_DURATION_MIN && dur <= MAX_EVENT_DURATION_MIN;
  });
}

export function clampEventEndTime(startTime: string, preferredEnd: string): string {
  const valid = eventEndTimeOptions(startTime);
  if (valid.length === 0) return preferredEnd;
  if (valid.includes(preferredEnd)) return preferredEnd;
  return valid[0]!;
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatDateParts(dateIso: string): { weekday: string; dateText: string } {
  const date = new Date(`${dateIso}T12:00:00`);
  return {
    weekday: date.toLocaleDateString([], { weekday: "long" }),
    dateText: date.toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" }),
  };
}

export function formatTimer(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function formatHourLabel(dateIso: string, hour: number): string {
  return new Date(`${dateIso}T${String(hour).padStart(2, "0")}:00:00`).toLocaleTimeString([], { hour: "numeric" });
}

export function timeInputFromIso(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** ISO timestamp for the planner calendar day at the given local HH:MM. */
export function isoAtDateHhmm(dateIso: string, time: string): string {
  return new Date(`${dateIso}T${time}:00`).toISOString();
}

export function addMinutesIso(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

export function minutesFromDayStart(iso: string): number {
  const date = new Date(iso);
  return date.getHours() * 60 + date.getMinutes();
}

// --- Planner-day convenience (`PLANNER_DATE_ISO`) ---

/** Convenience for the fixed planner day (same as legacy `isoAtTodayTime`). */
export function isoAtPlannerDayTime(time: string): string {
  return isoAtDateHhmm(PLANNER_DATE_ISO, time);
}

export function formatSelectTimePlanner(time: string): string {
  return formatSelectTime(PLANNER_DATE_ISO, time);
}

export function formatEndOptionLabelPlanner(startTime: string, optionTime: string): string {
  return formatEndOptionLabel(PLANNER_DATE_ISO, startTime, optionTime);
}

export function formatHourLabelPlanner(hour: number): string {
  return formatHourLabel(PLANNER_DATE_ISO, hour);
}
