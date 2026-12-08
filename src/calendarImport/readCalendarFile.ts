import { strFromU8, unzipSync } from 'fflate';
import { CalendarFileError, type CalendarSource } from './types';

const isZip = (b: Uint8Array) =>
  b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** Splits `<name>_<id>.ics` at the last underscore; null when it doesn't follow the pattern. */
function parseEntryName(fileName: string): { name: string; id: string } | null {
  const base = (fileName.split('/').pop() ?? fileName).replace(/\.ics$/i, '');
  const i = base.lastIndexOf('_');
  if (i <= 0 || i === base.length - 1) return null;
  return { name: base.slice(0, i), id: base.slice(i + 1) };
}

function calName(icsText: string): string | null {
  const m = /^X-WR-CALNAME[^:\r\n]*:(.*)$/im.exec(icsText);
  return m && m[1].trim() ? m[1].trim() : null;
}

function fromIcs(fileName: string, icsText: string, preferEntryName: boolean): CalendarSource {
  const parsed = parseEntryName(fileName);
  const base = (fileName.split('/').pop() ?? fileName).replace(/\.ics$/i, '');
  const name = preferEntryName && parsed ? parsed.name : (calName(icsText) ?? parsed?.name ?? base);
  const key = parsed ? parsed.id : name;
  return { key, name, ownerEmail: parsed && parsed.id.includes('@') ? parsed.id : null, icsText };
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
