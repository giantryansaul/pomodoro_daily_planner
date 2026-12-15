import type { ScheduleBlock } from '../types';

export const FOCUS_MINUTES = 25;
export const BREAK_MINUTES = 5;
export const FOCUS_SESSION_MINUTES = FOCUS_MINUTES + BREAK_MINUTES;

const MINUTE_MS = 60_000;
const FIVE_MINUTES_MS = 5 * MINUTE_MS;
const SESSION_MS = FOCUS_SESSION_MINUTES * MINUTE_MS;

export type BusyRange = { startMs: number; endMs: number };
export type PlacedPomodoro = { focusStartMs: number; focusEndMs: number; breakEndMs: number };

export function roundToFiveMinutes(ms: number): number {
  return Math.round(ms / FIVE_MINUTES_MS) * FIVE_MINUTES_MS;
}

export function ceilToFiveMinutes(ms: number): number {
  return Math.ceil(ms / FIVE_MINUTES_MS) * FIVE_MINUTES_MS;
}

/**
 * Moves `cursor` forward past any busy range overlapping `[cursor, cursor + 30 min)`.
 * It lands on the first 5-minute mark at or after the range's end, so spills stay on the grid
 * even past an event that ends off a mark (imported or typed-in times).
 */
function skipBusy(cursor: number, busy: BusyRange[]): number {
  let next = cursor;
  let moved = true;
  while (moved) {
    moved = false;
    for (const range of busy) {
      if (range.startMs < next + SESSION_MS && range.endMs > next) {
        next = ceilToFiveMinutes(range.endMs);
        moved = true;
      }
    }
  }
  return next;
}

export function placePomodoros(input: {
  startMs: number;
  count: number;
  busy: BusyRange[];
  dayEndMs: number;
}): { placed: PlacedPomodoro[]; unplacedCount: number } {
  const placed: PlacedPomodoro[] = [];
  let cursor = roundToFiveMinutes(input.startMs);
  while (placed.length < input.count) {
    cursor = skipBusy(cursor, input.busy);
    if (cursor + SESSION_MS > input.dayEndMs) break;
    placed.push({
      focusStartMs: cursor,
      focusEndMs: cursor + FOCUS_MINUTES * MINUTE_MS,
      breakEndMs: cursor + SESSION_MS,
    });
    cursor += SESSION_MS;
  }
  return { placed, unplacedCount: input.count - placed.length };
}

export function busyRangesFromTimeline(
  blocks: ScheduleBlock[],
  excludeBlockIds?: ReadonlySet<string>,
): BusyRange[] {
  return blocks
    .filter((block) => !excludeBlockIds?.has(block.id))
    .map((block) => ({
      startMs: new Date(block.startTimeIso).getTime(),
      endMs: new Date(block.endTimeIso).getTime(),
    }));
}

export function nextOpenSlot(input: {
  nowMs: number;
  dayStartMs: number;
  dayEndMs: number;
  busy: BusyRange[];
}): { startMs: number; endMs: number } | null {
  const startMs = skipBusy(Math.max(ceilToFiveMinutes(input.nowMs), input.dayStartMs), input.busy);
  if (startMs + SESSION_MS > input.dayEndMs) return null;
  const nextBusyStart = input.busy
    .filter((range) => range.startMs >= startMs)
    .reduce((min, range) => Math.min(min, range.startMs), input.dayEndMs);
  return { startMs, endMs: Math.min(nextBusyStart, input.dayEndMs) };
}

export function focusAndBreakBlocks(
  placed: PlacedPomodoro[],
  source: {
    dayPlanId: string;
    label: string;
    sourceTaskId: string | null;
    sourceDailyRecurringId: string | null;
  },
): ScheduleBlock[] {
  const make = (
    blockType: 'focus' | 'break',
    label: string,
    startMs: number,
    endMs: number,
  ): ScheduleBlock => ({
    id: crypto.randomUUID(),
    dayPlanId: source.dayPlanId,
    sourceTaskId: source.sourceTaskId,
    sourceDailyRecurringId: source.sourceDailyRecurringId,
    sourceEventId: null,
    blockType,
    label,
    startTimeIso: new Date(startMs).toISOString(),
    endTimeIso: new Date(endMs).toISOString(),
    sequenceIndex: 0,
    status: 'planned',
  });
  return placed.flatMap((p) => [
    make('focus', source.label, p.focusStartMs, p.focusEndMs),
    make('break', 'Break', p.focusEndMs, p.breakEndMs),
  ]);
}
