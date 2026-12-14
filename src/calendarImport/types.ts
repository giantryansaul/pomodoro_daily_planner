export interface CalendarSource {
  key: string; // stable id used for picks + per-calendar replacement
  name: string; // shown in the checklist
  ownerEmail: string | null; // used to detect declined; null when unknown
  icsText: string;
}

export interface ImportInput {
  calendarKey: string;
  externalId: string; // `${UID}|${original occurrence start as UTC ISO}`. Not calendar-scoped
  dateIso: string; // local day this clipped piece belongs to
  title: string;
  startTimeIso: string; // UTC toISOString
  endTimeIso: string;
}

export class CalendarFileError extends Error {}
