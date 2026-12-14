import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { CalendarFileError } from './types';
import { readCalendarFile } from './readCalendarFile';

const ics = (calName?: string) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...(calName ? [`X-WR-CALNAME:${calName}`] : []),
    'END:VCALENDAR',
  ].join('\r\n');

const zip = (files: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

describe('readCalendarFile', () => {
  it('reads each .ics entry of a Google export zip', () => {
    const bytes = zip({
      'Work Stuff_me@example.com.ics': ics(),
      'Family_fam123@group.calendar.google.com.ics': ics(),
    });
    const sources = readCalendarFile('me@example.com.ical.zip', bytes);
    expect(sources.map((s) => s.key)).toEqual(['me@example.com', 'fam123@group.calendar.google.com']);
    expect(sources.map((s) => s.name)).toEqual(['Work Stuff', 'Family']);
    expect(sources.map((s) => s.ownerEmail)).toEqual(sources.map((s) => s.key));
    expect(sources[0].icsText).toContain('BEGIN:VCALENDAR');
  });

  it('splits on the last underscore', () => {
    const [s] = readCalendarFile('x.zip', zip({ 'My_Team_cal@x.com.ics': ics() }));
    expect(s.name).toBe('My_Team');
    expect(s.key).toBe('cal@x.com');
  });

  it('keeps underscores inside the calendar id', () => {
    const [s] = readCalendarFile('x.zip', zip({ 'Ryan Saul_first_last@corp.com.ics': ics('Ryan Saul') }));
    expect(s.name).toBe('Ryan Saul');
    expect(s.key).toBe('first_last@corp.com');
    expect(s.ownerEmail).toBe('first_last@corp.com');
  });

  it('uses an email-like single-file name as the calendar id', () => {
    const [s] = readCalendarFile('me@example.com.ics', strToU8(ics('Me')));
    expect(s.name).toBe('Me');
    expect(s.key).toBe('me@example.com');
    expect(s.ownerEmail).toBe('me@example.com');
  });

  it('reads a single .ics without an id in its name', () => {
    const [s] = readCalendarFile('basic.ics', strToU8(ics('Ryan')));
    expect(s.name).toBe('Ryan');
    expect(s.key).toBe('Ryan');
    expect(s.ownerEmail).toBeNull();
  });

  it('rejects a non-calendar file', () => {
    expect(() => readCalendarFile('a.zip', zip({ 'notes.txt': 'hi' }))).toThrow(CalendarFileError);
    expect(() => readCalendarFile('a.txt', strToU8('hello'))).toThrow(CalendarFileError);
  });
});
