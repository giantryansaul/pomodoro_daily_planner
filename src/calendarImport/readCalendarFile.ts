import { strFromU8, unzipSync } from 'fflate';
import { CalendarFileError, type CalendarSource } from './types';

const isZip = (b: Uint8Array) =>
  b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

const baseName = (fileName: string) => (fileName.split('/').pop() ?? fileName).replace(/\.ics$/i, '');

function calName(icsText: string): string | null {
  const m = /^X-WR-CALNAME[^:\r\n]*:(.*)$/im.exec(icsText);
  return m && m[1].trim() ? m[1].trim() : null;
}

/**
 * Splits a `<name>_<id>` base name. When it starts with the calendar's X-WR-CALNAME and `_`, the rest is the id
 * (ids such as `first_last@corp.com` may hold underscores); otherwise it splits at the last underscore.
 * Null when it doesn't follow the pattern.
 */
function splitBaseName(base: string, wrName: string | null): { name: string; id: string } | null {
  if (wrName && base.length > wrName.length + 1 && base.startsWith(`${wrName}_`)) {
    return { name: wrName, id: base.slice(wrName.length + 1) };
  }
  const i = base.lastIndexOf('_');
  if (i <= 0 || i === base.length - 1) return null;
  return { name: base.slice(0, i), id: base.slice(i + 1) };
}

function fromIcs(fileName: string, icsText: string, preferEntryName: boolean): CalendarSource {
  const base = baseName(fileName);
  const wrName = calName(icsText);
  const parsed = splitBaseName(base, wrName);
  // A bare `<email>.ics` names its calendar by id too, so it gets the same key as the zip entry would.
  const id = parsed?.id ?? (base.includes('@') ? base : null);
  const name = preferEntryName && parsed ? parsed.name : (wrName ?? parsed?.name ?? base);
  return { key: id ?? name, name, ownerEmail: id && id.includes('@') ? id : null, icsText };
}

export function readCalendarFile(fileName: string, bytes: Uint8Array): CalendarSource[] {
  let sources: CalendarSource[];
  if (isZip(bytes)) {
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(bytes);
    } catch {
      throw new CalendarFileError('That zip file could not be read.');
    }
    sources = Object.entries(entries)
      .filter(([entry]) => entry.toLowerCase().endsWith('.ics'))
      .map(([entry, data]) => ({ entry, text: strFromU8(data) }))
      .filter(({ text }) => text.includes('BEGIN:VCALENDAR'))
      .map(({ entry, text }) => fromIcs(entry, text, true));
  } else {
    const text = strFromU8(bytes);
    sources = text.includes('BEGIN:VCALENDAR') ? [fromIcs(fileName, text, false)] : [];
  }
  if (sources.length === 0) {
    throw new CalendarFileError('No calendar found. Choose a Google Calendar export (.zip or .ics).');
  }
  return sources;
}
