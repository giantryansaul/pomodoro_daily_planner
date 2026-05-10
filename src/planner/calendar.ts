import type { ScheduleBlock as Block } from "../types";
import { TIME_OPTIONS } from "./constants";
import type { CalendarBoundsRect, CalendarItem } from "./types";
import { blockEndMs, blockStartMs, blocksAreAdjacent, rangesOverlap, sortByStartTime } from "./blocks";
import { minutesFromDayStart, parseHhmmToMinutes } from "./time";

export type { CalendarBoundsRect, CalendarItem } from "./types";

function assignMeetingLanes(events: Block[]): Map<string, { laneIndex: number; laneCount: number }> {
  const laneMap = new Map<string, { laneIndex: number; laneCount: number }>();
  const sortedEvents = sortByStartTime(events);
  let group: Block[] = [];
  let groupEnd = 0;

  function flushGroup(): void {
    if (group.length === 0) return;
    const laneEnds: number[] = [];
    const assignments = new Map<string, number>();
    for (const eventBlock of group) {
      const reusableLane = laneEnds.findIndex((laneEnd) => laneEnd <= blockStartMs(eventBlock));
      const laneIndex = reusableLane === -1 ? laneEnds.length : reusableLane;
      laneEnds[laneIndex] = blockEndMs(eventBlock);
      assignments.set(eventBlock.id, laneIndex);
    }
    const laneCount = Math.max(1, laneEnds.length);
    for (const eventBlock of group) {
      laneMap.set(eventBlock.id, { laneIndex: assignments.get(eventBlock.id) ?? 0, laneCount });
    }
    group = [];
    groupEnd = 0;
  }

  for (const eventBlock of sortedEvents) {
    if (group.length > 0 && blockStartMs(eventBlock) >= groupEnd) {
      flushGroup();
    }
    group.push(eventBlock);
    groupEnd = Math.max(groupEnd, blockEndMs(eventBlock));
  }
  flushGroup();

  return laneMap;
}

export function buildCalendarItems(blocks: Block[]): CalendarItem[] {
  const consumedBreakIds = new Set<string>();
  const eventLaneMap = assignMeetingLanes(blocks.filter((block) => block.blockType === "fixed_event" || block.blockType === "recurring_event"));
  const calendarItems: CalendarItem[] = [];

  blocks.forEach((block, index) => {
    if (consumedBreakIds.has(block.id)) return;
    if (block.blockType === "focus") {
      const nextBlock = blocks[index + 1];
      const breakBlock =
        nextBlock?.blockType === "break" && blocksAreAdjacent(block, nextBlock) ? nextBlock : undefined;
      if (breakBlock) {
        consumedBreakIds.add(breakBlock.id);
      }
      calendarItems.push({ id: block.id, block, breakBlock, kind: "focus-session", laneIndex: 0, laneCount: 1 });
      return;
    }
    if (block.blockType === "fixed_event" || block.blockType === "recurring_event") {
      const lane = eventLaneMap.get(block.id) ?? { laneIndex: 0, laneCount: 1 };
      calendarItems.push({ id: block.id, block, kind: "fixed_event", ...lane });
      return;
    }
  });

  return calendarItems;
}

export function calendarItemEndMs(item: CalendarItem): number {
  return item.breakBlock ? blockEndMs(item.breakBlock) : blockEndMs(item.block);
}

export function countTimelineConflicts(items: CalendarItem[]): number {
  let conflictCount = 0;
  const focusSessions = items.filter((item) => item.kind === "focus-session");
  const meetings = items.filter((item) => item.kind === "fixed_event");

  for (const item of items) {
    if (blockStartMs(item.block) >= calendarItemEndMs(item)) {
      conflictCount += 1;
    }
  }

  focusSessions.forEach((session, index) => {
    const sessionStart = blockStartMs(session.block);
    const sessionEnd = calendarItemEndMs(session);
    for (const meeting of meetings) {
      if (rangesOverlap(sessionStart, sessionEnd, blockStartMs(meeting.block), blockEndMs(meeting.block))) {
        conflictCount += 1;
      }
    }
    for (const otherSession of focusSessions.slice(index + 1)) {
      if (rangesOverlap(sessionStart, sessionEnd, blockStartMs(otherSession.block), calendarItemEndMs(otherSession))) {
        conflictCount += 1;
      }
    }
  });

  return conflictCount;
}

export function snapMinutesToNearestSlot(minutesFromMidnight: number): string {
  const wrapped = ((minutesFromMidnight % 1440) + 1440) % 1440;
  let best = TIME_OPTIONS[0]!;
  let bestDiff = Infinity;
  for (const t of TIME_OPTIONS) {
    const m = parseHhmmToMinutes(t);
    const d = Math.abs(m - wrapped);
    if (d < bestDiff) {
      bestDiff = d;
      best = t;
    }
  }
  return best;
}

export function minutesOfDayFromGridY(yWithinGrid: number, gridHeight: number, bounds: CalendarBoundsRect): number {
  const frac = gridHeight <= 0 ? 0 : Math.max(0, Math.min(1, yWithinGrid / gridHeight));
  return bounds.startHour * 60 + frac * bounds.totalMinutes;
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
