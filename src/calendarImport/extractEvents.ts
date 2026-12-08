import ICAL from 'ical.js';
import { addDaysIso } from '../planner/constants';
import { CalendarFileError, type CalendarSource, type ImportInput } from './types';

type Component = ICAL.Component;
type IcalEvent = ICAL.Event;

interface Range {
  start: Date;
  end: Date;
}

/** One occurrence of an event, before it is clipped to days. */
interface Occurrence extends Range {
  calendarKey: string;
  externalId: string;
  title: string;
  free: boolean;
  declined: boolean;
}

const localMidnight = (dateIso: string) => new Date(`${dateIso}T00:00:00`);

const overlaps = (a: Range, b: Range) => a.start < b.end && a.end > b.start;

function parseCalendars(icsText: string): Component[] {
  try {
    const jcal: unknown[] = ICAL.parse(icsText);
    // ICAL.parse returns one jCal component, or an array of them when the text holds several.
    const roots = (typeof jcal[0] === 'string' ? [jcal] : jcal) as unknown[][];
    return roots.map((root) => new ICAL.Component(root));
  } catch {
    throw new CalendarFileError('That calendar file could not be read.');
  }
}

/**
 * Groups VEVENTs by UID so each series only sees its own RECURRENCE-ID exceptions.
 * (Without explicit exceptions, ICAL.Event relates every exception in the VCALENDAR, whatever its UID.)
 */
function groupByUid(roots: Component[]) {
  const groups = new Map<string, { master: Component | null; exceptions: Component[] }>();
  for (const vevent of roots.flatMap((root) => root.getAllSubcomponents('vevent'))) {
    const uid = String(vevent.getFirstPropertyValue('uid') ?? '');
    let group = groups.get(uid);
    if (!group) groups.set(uid, (group = { master: null, exceptions: [] }));
    if (vevent.hasProperty('recurrence-id')) group.exceptions.push(vevent);
    else group.master ??= vevent;
  }
  return [...groups.entries()].map(([uid, group]) => ({ uid, ...group }));
}

const propUpper = (event: IcalEvent, name: string) =>
  String(event.component.getFirstPropertyValue(name) ?? '').toUpperCase();

const isCancelled = (event: IcalEvent) => propUpper(event, 'status') === 'CANCELLED';

/** `owner` is lower-cased; matched against each ATTENDEE's mailto only, never its CN. */
function ownerDeclined(event: IcalEvent, owner: string | null): boolean {
  if (!owner) return false;
  return event.attendees.some(
    (attendee) =>
      String(attendee.getFirstValue() ?? '')
        .replace(/^mailto:/i, '')
        .trim()
        .toLowerCase() === owner &&
      String(attendee.getParameter('partstat') ?? '').toUpperCase() === 'DECLINED',
  );
}

function* occurrencesOf(
  uid: string,
  master: Component | null,
  exceptions: Component[],
  ctx: { calendarKey: string; owner: string | null; window: Range },
): Generator<Occurrence> {
  const toOccurrence = (item: IcalEvent, recurrenceId: ICAL.Time, start: ICAL.Time, end: ICAL.Time) => {
    if (isCancelled(item) || start.isDate) return null;
    const range = { start: start.toJSDate(), end: end.toJSDate() };
    if (range.end < range.start || !overlaps(range, ctx.window)) return null;
    return {
      ...range,
      calendarKey: ctx.calendarKey,
      externalId: `${uid}|${recurrenceId.toJSDate().toISOString()}`,
      title: String(item.summary ?? '').trim() || 'Busy',
      free: propUpper(item, 'transp') === 'TRANSPARENT',
      declined: ownerDeclined(item, ctx.owner),
    };
  };

  if (!master) {
    // Exceptions whose series isn't in the file (e.g. invited to a single instance).
    for (const component of exceptions) {
      const event = new ICAL.Event(component);
      const occurrence = toOccurrence(event, event.recurrenceId, event.startDate, event.endDate);
      if (occurrence) yield occurrence;
    }
    return;
  }

  const series = new ICAL.Event(master, { exceptions, strictExceptions: true });
  if (isCancelled(series)) return;

  // Iterate original starts up to the window end, or further when an exception moves a later instance into the window.
  let iterateUntil = ctx.window.end;
  for (const component of exceptions) {
    const exception = new ICAL.Event(component);
    const originalStart = exception.recurrenceId.toJSDate();
    if (exception.startDate.toJSDate() < ctx.window.end && originalStart >= iterateUntil) {
      iterateUntil = new Date(originalStart.getTime() + 1);
    }
  }

  // RRULE expansion must start at DTSTART (starting later changes the rule's meaning), so skip up to the window.
  const iterator = series.iterator();
  for (let next = iterator.next(); next && next.toJSDate() < iterateUntil; next = iterator.next()) {
    const details = series.getOccurrenceDetails(next);
    const occurrence = toOccurrence(details.item, details.recurrenceId, details.startDate, details.endDate);
    if (occurrence) yield occurrence;
  }
}

function clipToDays(occurrence: Occurrence, dates: string[]): ImportInput[] {
  return dates.flatMap((dateIso) => {
    const day = { start: localMidnight(dateIso), end: localMidnight(addDaysIso(dateIso, 1)) };
    if (!overlaps(occurrence, day)) return [];
    const start = occurrence.start > day.start ? occurrence.start : day.start;
    const end = occurrence.end < day.end ? occurrence.end : day.end;
    return [
      {
        calendarKey: occurrence.calendarKey,
        externalId: occurrence.externalId,
        dateIso,
        title: occurrence.title,
        startTimeIso: start.toISOString(),
        endTimeIso: end.toISOString(),
      },
    ];
  });
}

/**
 * Expands the calendars into day pieces for `dates` (consecutive local day keys): one piece per occurrence
 * per local day it overlaps. Skips all-day, cancelled and owner-declined events, and free events unless
 * `includeFree`. An occurrence in several calendars is kept once (first source wins), and dropped if any copy
 * is declined. Sorted by `startTimeIso`. A malformed series or unreadable calendar is skipped; throws
 * `CalendarFileError` only when none of `sources` can be read.
 */
export function extractImportInputs(
  sources: CalendarSource[],
  opts: { dates: string[]; includeFree: boolean; fallbackOwnerEmail: string | null },
): ImportInput[] {
  const { dates } = opts;
  if (dates.length === 0) return [];
  const window = { start: localMidnight(dates[0]), end: localMidnight(addDaysIso(dates[dates.length - 1], 1)) };

  const byExternalId = new Map<string, Occurrence>();
  let parsedSources = 0;
  for (const source of sources) {
    let roots: Component[];
    try {
      roots = parseCalendars(source.icsText);
    } catch {
      continue; // An unreadable calendar is skipped; the import fails only when none can be read.
    }
    parsedSources += 1;
    const owner = (source.ownerEmail ?? opts.fallbackOwnerEmail)?.trim().toLowerCase() || null;
    const ctx = { calendarKey: source.key, owner, window };
    for (const { uid, master, exceptions } of groupByUid(roots)) {
      let occurrences: Occurrence[];
      try {
        occurrences = [...occurrencesOf(uid, master, exceptions, ctx)];
      } catch {
        continue; // A malformed series (e.g. no DTSTART, a bad date) is skipped whole.
      }
      for (const occurrence of occurrences) {
        const kept = byExternalId.get(occurrence.externalId);
        if (!kept) byExternalId.set(occurrence.externalId, occurrence);
        else if (occurrence.declined) kept.declined = true;
      }
    }
  }
  if (sources.length > 0 && parsedSources === 0) {
    throw new CalendarFileError('That calendar file could not be read.');
  }

  return [...byExternalId.values()]
    .filter((occurrence) => !occurrence.declined && (opts.includeFree || !occurrence.free))
    .flatMap((occurrence) => clipToDays(occurrence, dates))
    .sort((a, b) => (a.startTimeIso < b.startTimeIso ? -1 : a.startTimeIso > b.startTimeIso ? 1 : 0));
}
