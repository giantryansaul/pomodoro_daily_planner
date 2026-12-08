process.env.TZ = 'America/Los_Angeles';

import { describe, expect, it } from 'vitest';
import { addDaysIso } from '../planner/constants';
import { extractImportInputs } from './extractEvents';
import { CalendarFileError, type CalendarSource } from './types';

const ME = 'me@example.com';

const LA_TIMEZONE = [
  'BEGIN:VTIMEZONE',
  'TZID:America/Los_Angeles',
  'X-LIC-LOCATION:America/Los_Angeles',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:-0800',
  'TZOFFSETTO:-0700',
  'TZNAME:PDT',
  'DTSTART:19700308T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:-0700',
  'TZOFFSETTO:-0800',
  'TZNAME:PST',
  'DTSTART:19701101T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];

function vevent(...lines: string[]): string[] {
  return ['BEGIN:VEVENT', 'STATUS:CONFIRMED', 'TRANSP:OPAQUE', ...lines, 'END:VEVENT'];
}

function ics(...events: string[][]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Me',
    'X-WR-TIMEZONE:America/Los_Angeles',
    ...LA_TIMEZONE,
    ...events.flat(),
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

const attendee = (email: string, partstat: string, cn = 'Someone') =>
  `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=${partstat};CN=${cn};X-NUM-GUESTS=0:mailto:${email}`;

const source = (icsText: string, over: Partial<CalendarSource> = {}): CalendarSource => ({
  key: ME,
  name: 'Me',
  ownerEmail: ME,
  icsText,
  ...over,
});

const week = (first: string) => Array.from({ length: 7 }, (_, i) => addDaysIso(first, i));

const DATES = week('2026-11-29');

function extract(
  sources: CalendarSource[],
  opts: Partial<{ dates: string[]; includeFree: boolean; fallbackOwnerEmail: string | null }> = {},
) {
  return extractImportInputs(sources, {
    dates: DATES,
    includeFree: true,
    fallbackOwnerEmail: null,
    ...opts,
  });
}

/** UTC ISO of a local (America/Los_Angeles) wall-clock time. */
const local = (wallClock: string) => new Date(wallClock).toISOString();

describe('extractImportInputs', () => {
  it('imports a timed meeting with UTC times', () => {
    const text = ics(
      vevent('UID:m1', 'SUMMARY:Standup', 'DTSTART:20261129T170000Z', 'DTEND:20261129T173000Z'),
    );
    expect(extract([source(text)])).toEqual([
      {
        calendarKey: ME,
        externalId: 'm1|2026-11-29T17:00:00.000Z',
        dateIso: '2026-11-29',
        title: 'Standup',
        startTimeIso: '2026-11-29T17:00:00.000Z',
        endTimeIso: '2026-11-29T17:30:00.000Z',
      },
    ]);
  });

  it('lands an evening-local meeting on its local day', () => {
    const text = ics(
      vevent('UID:eve', 'SUMMARY:Evening', 'DTSTART:20261130T040000Z', 'DTEND:20261130T050000Z'),
    );
    const pieces = extract([source(text)]);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].dateIso).toBe('2026-11-29');
    expect(pieces[0].startTimeIso).toBe('2026-11-30T04:00:00.000Z');
  });

  it('skips all-day, cancelled, and declined events', () => {
    const text = ics(
      vevent('UID:allday', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20261130', 'DTEND;VALUE=DATE:20261201'),
      [
        'BEGIN:VEVENT',
        'UID:cancelled',
        'SUMMARY:Cancelled',
        'STATUS:CANCELLED',
        'DTSTART:20261130T170000Z',
        'DTEND:20261130T180000Z',
        'END:VEVENT',
      ],
      vevent(
        'UID:declined',
        'SUMMARY:Declined',
        'DTSTART:20261201T170000Z',
        'DTEND:20261201T180000Z',
        attendee('boss@example.com', 'ACCEPTED'),
        attendee('ME@Example.com', 'DECLINED', 'Me'),
      ),
    );
    expect(extract([source(text)])).toEqual([]);

    const withControl = text.replace(
      'END:VCALENDAR',
      [...vevent('UID:kept', 'SUMMARY:Kept', 'DTSTART:20261202T170000Z', 'DTEND:20261202T180000Z'), 'END:VCALENDAR'].join('\r\n'),
    );
    expect(extract([source(withControl)]).map((p) => p.title)).toEqual(['Kept']);
  });

  it('imports tentative and needs-action meetings, sorted by start', () => {
    const text = ics(
      vevent(
        'UID:needs',
        'SUMMARY:Needs action',
        'DTSTART:20261202T170000Z',
        'DTEND:20261202T180000Z',
        attendee(ME, 'NEEDS-ACTION'),
      ),
      vevent(
        'UID:tent',
        'SUMMARY:Tentative',
        'DTSTART:20261201T170000Z',
        'DTEND:20261201T180000Z',
        attendee(ME, 'TENTATIVE'),
      ),
    );
    expect(extract([source(text)]).map((p) => p.title)).toEqual(['Tentative', 'Needs action']);
  });

  it('drops free events only when includeFree is off', () => {
    const text = ics([
      'BEGIN:VEVENT',
      'UID:free',
      'SUMMARY:Focus',
      'STATUS:CONFIRMED',
      'TRANSP:TRANSPARENT',
      'DTSTART:20261130T170000Z',
      'DTEND:20261130T180000Z',
      attendee(ME, 'ACCEPTED'),
      'END:VEVENT',
    ]);
    expect(extract([source(text)], { includeFree: true })).toHaveLength(1);
    expect(extract([source(text)], { includeFree: false })).toHaveLength(0);
  });

  it('titles an untitled event Busy', () => {
    const text = ics(
      vevent('UID:blank', 'SUMMARY:   ', 'DTSTART:20261130T170000Z', 'DTEND:20261130T180000Z'),
      vevent('UID:none', 'DTSTART:20261201T170000Z', 'DTEND:20261201T180000Z'),
      vevent('UID:padded', 'SUMMARY:  Review  ', 'DTSTART:20261202T170000Z', 'DTEND:20261202T180000Z'),
    );
    expect(extract([source(text)]).map((p) => p.title)).toEqual(['Busy', 'Busy', 'Review']);
  });

  it('clips an overnight event into both days', () => {
    const text = ics(
      vevent(
        'UID:night',
        'SUMMARY:Deploy',
        'DTSTART;TZID=America/Los_Angeles:20261129T220000',
        'DTEND;TZID=America/Los_Angeles:20261130T020000',
      ),
    );
    const externalId = `night|${local('2026-11-29T22:00:00')}`;
    expect(extract([source(text)])).toEqual([
      {
        calendarKey: ME,
        externalId,
        dateIso: '2026-11-29',
        title: 'Deploy',
        startTimeIso: local('2026-11-29T22:00:00'),
        endTimeIso: new Date('2026-11-30T00:00:00').toISOString(),
      },
      {
        calendarKey: ME,
        externalId,
        dateIso: '2026-11-30',
        title: 'Deploy',
        startTimeIso: new Date('2026-11-30T00:00:00').toISOString(),
        endTimeIso: local('2026-11-30T02:00:00'),
      },
    ]);
  });

  it('uses local midnights on the 25-hour DST day', () => {
    const text = ics(
      vevent(
        'UID:dst',
        'SUMMARY:Late',
        'DTSTART;TZID=America/Los_Angeles:20261101T233000',
        'DTEND;TZID=America/Los_Angeles:20261102T003000',
      ),
    );
    const pieces = extract([source(text)], { dates: week('2026-11-01') });
    expect(pieces.map((p) => [p.dateIso, p.startTimeIso, p.endTimeIso])).toEqual([
      ['2026-11-01', local('2026-11-01T23:30:00'), new Date('2026-11-02T00:00:00').toISOString()],
      ['2026-11-02', new Date('2026-11-02T00:00:00').toISOString(), local('2026-11-02T00:30:00')],
    ]);
    // Midnight after the fall-back day is 08:00Z, not 24h after the 07:00Z start of the day.
    expect(pieces[0].endTimeIso).toBe('2026-11-02T08:00:00.000Z');
  });

  it('expands a weekly series with an EXDATE and a moved instance', () => {
    // Weekly on Sunday and Tuesday from Mon 11-23 (DTSTART counts as the first instance).
    // The exception comes before its master, as in Google exports.
    const text = ics(
      vevent(
        'UID:weekly',
        'SUMMARY:Sync (moved)',
        'RECURRENCE-ID;TZID=America/Los_Angeles:20261129T090000',
        'DTSTART;TZID=America/Los_Angeles:20261130T100000',
        'DTEND;TZID=America/Los_Angeles:20261130T103000',
      ),
      vevent(
        'UID:weekly',
        'SUMMARY:Sync',
        'DTSTART;TZID=America/Los_Angeles:20261123T090000',
        'DTEND;TZID=America/Los_Angeles:20261123T093000',
        'RRULE:FREQ=WEEKLY;BYDAY=SU,TU',
        'EXDATE;TZID=America/Los_Angeles:20261201T090000',
      ),
    );
    expect(extract([source(text)])).toEqual([
      {
        calendarKey: ME,
        externalId: `weekly|${local('2026-11-29T09:00:00')}`,
        dateIso: '2026-11-30',
        title: 'Sync (moved)',
        startTimeIso: local('2026-11-30T10:00:00'),
        endTimeIso: local('2026-11-30T10:30:00'),
      },
    ]);
  });

  it("does not attach another series' exception", () => {
    // B's exception has the same RECURRENCE-ID as A's 11-29 occurrence.
    const text = ics(
      vevent(
        'UID:B',
        'SUMMARY:B moved',
        'RECURRENCE-ID:20261129T170000Z',
        'DTSTART:20261129T200000Z',
        'DTEND:20261129T203000Z',
      ),
      vevent(
        'UID:A',
        'SUMMARY:A',
        'DTSTART:20261122T170000Z',
        'DTEND:20261122T173000Z',
        'RRULE:FREQ=WEEKLY;COUNT=2',
      ),
      vevent(
        'UID:B',
        'SUMMARY:B',
        'DTSTART:20261128T170000Z',
        'DTEND:20261128T173000Z',
        'RRULE:FREQ=DAILY;COUNT=3',
      ),
    );
    expect(extract([source(text)]).map((p) => [p.externalId, p.title, p.startTimeIso])).toEqual([
      ['A|2026-11-29T17:00:00.000Z', 'A', '2026-11-29T17:00:00.000Z'],
      ['B|2026-11-29T17:00:00.000Z', 'B moved', '2026-11-29T20:00:00.000Z'],
      ['B|2026-11-30T17:00:00.000Z', 'B', '2026-11-30T17:00:00.000Z'],
    ]);
  });

  it('imports an instance moved into the window from after it', () => {
    const text = ics(
      vevent(
        'UID:later',
        'SUMMARY:Pulled in',
        'RECURRENCE-ID:20261213T170000Z',
        'DTSTART:20261204T170000Z',
        'DTEND:20261204T180000Z',
      ),
      vevent('UID:later', 'SUMMARY:Biweekly', 'DTSTART:20261115T170000Z', 'DTEND:20261115T180000Z', 'RRULE:FREQ=WEEKLY;INTERVAL=4'),
    );
    expect(extract([source(text)]).map((p) => [p.externalId, p.title, p.dateIso])).toEqual([
      ['later|2026-12-13T17:00:00.000Z', 'Pulled in', '2026-12-04'],
    ]);
  });

  it('imports an exception whose series is not in the file', () => {
    const text = ics(
      vevent(
        'UID:orphan',
        'SUMMARY:One instance',
        'RECURRENCE-ID:20261129T170000Z',
        'DTSTART:20261130T170000Z',
        'DTEND:20261130T180000Z',
      ),
    );
    expect(extract([source(text)]).map((p) => [p.externalId, p.startTimeIso])).toEqual([
      ['orphan|2026-11-29T17:00:00.000Z', '2026-11-30T17:00:00.000Z'],
    ]);
  });

  it('dedupes a meeting present in two calendars and honors a decline in either', () => {
    const team = 'team@example.com';
    const meeting = (partstat: string, email: string) =>
      ics(
        vevent(
          'UID:shared',
          'SUMMARY:Planning',
          'DTSTART:20261130T170000Z',
          'DTEND:20261130T180000Z',
          attendee(email, partstat),
        ),
      );
    const teamSource = (partstat: string) =>
      source(meeting(partstat, team), { key: team, name: 'Team', ownerEmail: team });

    expect(extract([source(meeting('ACCEPTED', ME)), teamSource('DECLINED')])).toEqual([]);

    const both = extract([source(meeting('ACCEPTED', ME)), teamSource('ACCEPTED')]);
    expect(both).toHaveLength(1);
    expect(both[0].calendarKey).toBe(ME);
  });

  it('matches the owner by mailto, never by CN', () => {
    const text = ics(
      vevent(
        'UID:cn',
        'SUMMARY:Other declined',
        'DTSTART:20261130T170000Z',
        'DTEND:20261130T180000Z',
        attendee('other@example.com', 'DECLINED', ME),
      ),
    );
    expect(extract([source(text)])).toHaveLength(1);
  });

  it('uses the fallback email when the source has none', () => {
    const text = ics(
      vevent(
        'UID:fb',
        'SUMMARY:Declined by me',
        'DTSTART:20261130T170000Z',
        'DTEND:20261130T180000Z',
        attendee(ME, 'DECLINED'),
      ),
    );
    const noOwner = source(text, { key: 'Work', ownerEmail: null });
    expect(extract([noOwner], { fallbackOwnerEmail: ME })).toEqual([]);
    // With no owner known at all, nothing counts as declined.
    expect(extract([noOwner], { fallbackOwnerEmail: null })).toHaveLength(1);
  });

  it('skips a VEVENT without DTSTART and still imports the rest', () => {
    const text = ics(
      vevent('UID:nostart', 'SUMMARY:Broken'),
      vevent('UID:ok', 'SUMMARY:Standup', 'DTSTART:20261129T170000Z', 'DTEND:20261129T173000Z'),
    );
    expect(extract([source(text)]).map((p) => p.title)).toEqual(['Standup']);
  });

  it('skips an event with a malformed date and still imports the rest', () => {
    const text = ics(
      vevent('UID:baddate', 'SUMMARY:Broken', 'DTSTART:2026XX29T170000Z', 'DTEND:20261129T173000Z'),
      vevent('UID:ok', 'SUMMARY:Standup', 'DTSTART:20261129T170000Z', 'DTEND:20261129T173000Z'),
    );
    expect(extract([source(text)]).map((p) => p.title)).toEqual(['Standup']);
  });

  it('skips an unparsable calendar when another calendar parses', () => {
    const good = ics(
      vevent('UID:ok', 'SUMMARY:Standup', 'DTSTART:20261129T170000Z', 'DTEND:20261129T173000Z'),
    );
    const bad = source('BEGIN:VCALENDAR\r\nnot a calendar line\r\nEND:VCALENDAR', { key: 'broken' });
    expect(extract([bad, source(good)]).map((p) => p.title)).toEqual(['Standup']);
  });

  it('throws CalendarFileError for unparseable text', () => {
    expect(() => extract([source('BEGIN:VCALENDAR\r\nnot a calendar line\r\nEND:VCALENDAR')])).toThrow(
      CalendarFileError,
    );
  });
});
