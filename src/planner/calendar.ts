import type { ScheduleBlock as Block } from "../types";
import type { CalendarBoundsRect, CalendarItem } from "./types";
import { blockEndMs, blockStartMs, blocksAreAdjacent, rangesOverlap } from "./blocks";
import { roundToFiveMinutes } from "./placement";
import { minutesFromDayStart, parseHhmmToMinutes } from "./time";

export type { CalendarBoundsRect, CalendarItem } from "./types";

/**
 * Splits overlapping calendar items into side-by-side lanes so none is painted over another.
 * Items that overlap nothing keep the full width.
 */
function assignLanes(items: CalendarItem[]): CalendarItem[] {
  const sorted = [...items].sort((a, b) => blockStartMs(a.block) - blockStartMs(b.block));
  const laneById = new Map<string, { laneIndex: number; laneCount: number }>();
  let group: CalendarItem[] = [];
  let groupEnd = 0;

  function flushGroup(): void {
    const laneEnds: number[] = [];
    const laneIndexById = new Map<string, number>();
    for (const item of group) {
      const reusableLane = laneEnds.findIndex((laneEnd) => laneEnd <= blockStartMs(item.block));
      const laneIndex = reusableLane === -1 ? laneEnds.length : reusableLane;
      laneEnds[laneIndex] = calendarItemEndMs(item);
      laneIndexById.set(item.id, laneIndex);
    }
    const laneCount = Math.max(1, laneEnds.length);
    for (const item of group) {
      laneById.set(item.id, { laneIndex: laneIndexById.get(item.id) ?? 0, laneCount });
    }
    group = [];
    groupEnd = 0;
  }

  for (const item of sorted) {
    if (group.length > 0 && blockStartMs(item.block) >= groupEnd) flushGroup();
    group.push(item);
    groupEnd = Math.max(groupEnd, calendarItemEndMs(item));
  }
  flushGroup();

  return items.map((item) => ({ ...item, ...(laneById.get(item.id) ?? { laneIndex: 0, laneCount: 1 }) }));
}

function hasNoSource(block: Block): boolean {
  return !block.sourceTaskId && !block.sourceDailyRecurringId;
}

function hasSameSource(a: Block, b: Block): boolean {
  return a.sourceTaskId === b.sourceTaskId && a.sourceDailyRecurringId === b.sourceDailyRecurringId;
}

/**
 * The break drawn with a focus block: the unclaimed break of the same source (task or recurring item) that
 * starts at the focus block's end, wherever it sorts. A legacy break with no source is the fallback.
 */
function breakForFocus(focus: Block, breaks: Block[], claimed: Set<string>): Block | undefined {
  const adjacent = breaks.filter((candidate) => !claimed.has(candidate.id) && blocksAreAdjacent(focus, candidate));
  return adjacent.find((candidate) => hasSameSource(focus, candidate)) ?? adjacent.find(hasNoSource);
}

export function buildCalendarItems(blocks: Block[]): CalendarItem[] {
  const breaks = blocks.filter((block) => block.blockType === "break");
  const claimedBreakIds = new Set<string>();
  const calendarItems: CalendarItem[] = [];

  for (const block of blocks) {
    if (block.blockType === "focus") {
      const breakBlock = breakForFocus(block, breaks, claimedBreakIds);
      if (breakBlock) claimedBreakIds.add(breakBlock.id);
      calendarItems.push({ id: block.id, block, breakBlock, kind: "focus-session", laneIndex: 0, laneCount: 1 });
      continue;
    }
    if (block.blockType === "fixed_event" || block.blockType === "recurring_event") {
      calendarItems.push({ id: block.id, block, kind: "fixed_event", laneIndex: 0, laneCount: 1 });
    }
  }

  return assignLanes(calendarItems);
}

export function calendarItemEndMs(item: CalendarItem): number {
  return item.breakBlock ? blockEndMs(item.breakBlock) : blockEndMs(item.block);
}

/** One problem on the timeline: two items sharing time, or (with `other` null) an item that ends before it starts. */
export type TimelineConflict = { item: CalendarItem; other: CalendarItem | null };

/**
 * Focus sessions that overlap an event or another focus session, plus items with an empty or inverted
 * time range. Events overlapping each other are allowed (double-booked meetings are the user's call).
 */
export function findTimelineConflicts(items: CalendarItem[]): TimelineConflict[] {
  const conflicts: TimelineConflict[] = [];
  const focusSessions = items.filter((item) => item.kind === "focus-session");
  const meetings = items.filter((item) => item.kind === "fixed_event");

  for (const item of items) {
    if (blockStartMs(item.block) >= calendarItemEndMs(item)) {
      conflicts.push({ item, other: null });
    }
  }

  focusSessions.forEach((session, index) => {
    const sessionStart = blockStartMs(session.block);
    const sessionEnd = calendarItemEndMs(session);
    for (const meeting of meetings) {
      if (rangesOverlap(sessionStart, sessionEnd, blockStartMs(meeting.block), blockEndMs(meeting.block))) {
        conflicts.push({ item: session, other: meeting });
      }
    }
    for (const otherSession of focusSessions.slice(index + 1)) {
      if (rangesOverlap(sessionStart, sessionEnd, blockStartMs(otherSession.block), calendarItemEndMs(otherSession))) {
        conflicts.push({ item: session, other: otherSession });
      }
    }
  });

  return conflicts;
}

export function countTimelineConflicts(items: CalendarItem[]): number {
  return findTimelineConflicts(items).length;
}

/** Ids of every calendar item involved in at least one conflict, for highlighting. */
export function conflictingItemIds(conflicts: TimelineConflict[]): Set<string> {
  const ids = new Set<string>();
  for (const { item, other } of conflicts) {
    ids.add(item.id);
    if (other) ids.add(other.id);
  }
  return ids;
}

export function minutesOfDayFromGridY(yWithinGrid: number, gridHeight: number, bounds: CalendarBoundsRect): number {
  const frac = gridHeight <= 0 ? 0 : Math.max(0, Math.min(1, yWithinGrid / gridHeight));
  return bounds.startHour * 60 + frac * bounds.totalMinutes;
}

/**
 * Local time under the pointer on the calendar grid, on a 5-minute mark.
 * `null` when the pointer is above or below the grid.
 */
export function pointerToStartMs(
  clientY: number,
  gridRect: { top: number; height: number },
  bounds: CalendarBoundsRect,
  dateIso: string,
): number | null {
  const yWithinGrid = clientY - gridRect.top;
  if (gridRect.height <= 0 || yWithinGrid < 0 || yWithinGrid > gridRect.height) return null;
  const minutesOfDay = minutesOfDayFromGridY(yWithinGrid, gridRect.height, bounds);
  const wholeMinutes = Math.floor(minutesOfDay);
  // setMinutes walks local wall-clock time, so a DST change earlier in the day is accounted for.
  const local = new Date(`${dateIso}T00:00:00`);
  local.setMinutes(wholeMinutes);
  return roundToFiveMinutes(local.getTime() + (minutesOfDay - wholeMinutes) * 60_000);
}

export function minuteDeltaFromDragDy(deltaY: number, gridHeight: number, bounds: CalendarBoundsRect): number {
  if (gridHeight <= 0) return 0;
  return (deltaY / gridHeight) * bounds.totalMinutes;
}

/** Start of the half-hour window (minutes from midnight) that contains `minutesFromMidnight`. */
export function halfHourSliceStartMin(minutesFromMidnight: number): number {
  const wrapped = ((minutesFromMidnight % 1440) + 1440) % 1440;
  return Math.floor(wrapped / 30) * 30;
}

export function calendarItemOverlapsSlice(item: CalendarItem, sliceStartMin: number, sliceEndMin: number): boolean {
  const itemStartMin = minutesFromDayStart(item.block.startTimeIso);
  const endIso = item.breakBlock?.endTimeIso ?? item.block.endTimeIso;
  const itemEndMin = minutesFromDayStart(endIso);
  return itemStartMin < sliceEndMin && itemEndMin > sliceStartMin;
}

export function isSliceFreeOfItems(sliceStartMin: number, items: CalendarItem[]): boolean {
  const sliceEndMin = sliceStartMin + 30;
  return !items.some((item) => calendarItemOverlapsSlice(item, sliceStartMin, sliceEndMin));
}

/**
 * Whether the empty-slot popover offers "Add task" on the half-hour slot starting at `sliceStartMin`.
 * Slots at or after the day end (the grid can stretch past it for a late event) cannot take a pomodoro,
 * so only "Add event" is offered there.
 */
export function slotOffersAddTask(sliceStartMin: number, dayEndHhmm: string): boolean {
  return sliceStartMin < parseHhmmToMinutes(dayEndHhmm);
}

/** Clamps the 30m clock slice to the visible grid window; used for band positioning. */
export function emptySlotBandLayout(
  sliceStartMin: number,
  bounds: CalendarBoundsRect,
): { topPct: number; heightPct: number } {
  const visStartMin = bounds.startHour * 60;
  const visEndMin = bounds.startHour * 60 + bounds.totalMinutes;
  const sliceEndMin = sliceStartMin + 30;
  const clampedStart = Math.max(sliceStartMin, visStartMin);
  const clampedEnd = Math.min(sliceEndMin, visEndMin);
  const topRel = clampedStart - visStartMin;
  const heightRel = Math.max(0, clampedEnd - clampedStart);
  return {
    topPct: (topRel / bounds.totalMinutes) * 100,
    heightPct: (heightRel / bounds.totalMinutes) * 100,
  };
}
