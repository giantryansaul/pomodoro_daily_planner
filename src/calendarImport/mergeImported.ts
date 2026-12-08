import type { FixedEvent } from '../types';
import type { ImportInput } from './types';

function isValidPiece(piece: ImportInput): boolean {
  const start = new Date(piece.startTimeIso).getTime();
  const end = new Date(piece.endTimeIso).getTime();
  return Number.isFinite(start) && Number.isFinite(end) && start < end;
}

/**
 * Merges one day's incoming imported pieces into that day's events. Manual events are never touched;
 * imported events are matched by `externalId` (in any calendar) so ids survive a re-upload.
 */
export function mergeImportedEvents(args: {
  existing: FixedEvent[];
  incoming: ImportInput[];
  replacedCalendarKeys: ReadonlySet<string>;
  dismissedExternalIds: ReadonlySet<string>;
  dayPlanId: string;
  newId: () => string;
}): { events: FixedEvent[]; removedIds: string[] } {
  const { existing, replacedCalendarKeys, dismissedExternalIds, dayPlanId, newId } = args;

  const incomingById = new Map<string, ImportInput>();
  for (const piece of args.incoming) {
    if (dismissedExternalIds.has(piece.externalId)) continue;
    if (!isValidPiece(piece)) continue;
    if (!incomingById.has(piece.externalId)) incomingById.set(piece.externalId, piece);
  }

  const matched = new Set<string>();
  const events: FixedEvent[] = [];
  const removedIds: string[] = [];

  for (const event of existing) {
    if (event.source !== 'import' || event.externalId === undefined) {
      events.push(event);
      continue;
    }
    const piece = incomingById.get(event.externalId);
    if (piece && !matched.has(event.externalId)) {
      matched.add(event.externalId);
      events.push({
        ...event,
        title: piece.title,
        startTimeIso: piece.startTimeIso,
        endTimeIso: piece.endTimeIso,
        calendarKey: piece.calendarKey,
      });
    } else if (event.calendarKey !== undefined && replacedCalendarKeys.has(event.calendarKey)) {
      removedIds.push(event.id);
    } else {
      events.push(event);
    }
  }

  for (const piece of incomingById.values()) {
    if (matched.has(piece.externalId)) continue;
    events.push({
      id: newId(),
      dayPlanId,
      title: piece.title,
      startTimeIso: piece.startTimeIso,
      endTimeIso: piece.endTimeIso,
      source: 'import',
      calendarKey: piece.calendarKey,
      externalId: piece.externalId,
    });
  }

  return { events, removedIds };
}
