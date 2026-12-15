import type { CSSProperties } from "react";
import { CALENDAR_VERTICAL_GAP_PX, HOUR_HEIGHT_PX, MIN_EVENT_DURATION_MIN, PLANNER_DATE_ISO } from "./constants";
import type { CalendarBoundsRect, CalendarItem } from "./types";
import { roundToFiveMinutes } from "./placement";
import { eventEndTimeOptions, isoAtPlannerDayTime, minutesFromDayStart, timeInputFromIso } from "./time";

const FIVE_MIN_MS = 5 * 60_000;

export type CalendarMoveDragState = {
  pointerId: number;
  itemId: string;
  startClientY: number;
  previewDeltaMinutes: number;
} | null;

export type CalendarResizeState = {
  pointerId: number;
  blockId: string;
  startClientY: number;
  previewEndIso: string;
} | null;

/** Top and height on the grid for the span `startIso`–`endIso`; the maths every calendar block uses. */
export function calendarSpanStyle(startIso: string, endIso: string, calendarBounds: CalendarBoundsRect): CSSProperties {
  const gridHeightPx = (calendarBounds.totalMinutes / 60) * HOUR_HEIGHT_PX;
  const startMinute = minutesFromDayStart(startIso) - calendarBounds.startHour * 60;
  const durationMinutes = Math.max(5, (new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000);
  const y0 = (startMinute / calendarBounds.totalMinutes) * gridHeightPx;
  const y1 = ((startMinute + durationMinutes) / calendarBounds.totalMinutes) * gridHeightPx;
  const gap = CALENDAR_VERTICAL_GAP_PX;
  const topPx = y0 + gap / 2;
  const heightPx = Math.max(y1 - y0 - gap, 10);
  return {
    top: `${(topPx / gridHeightPx) * 100}%`,
    height: `${(heightPx / gridHeightPx) * 100}%`,
  };
}

export function calendarItemStyle(item: CalendarItem, calendarBounds: CalendarBoundsRect): CSSProperties {
  const itemEndIso = item.breakBlock?.endTimeIso ?? item.block.endTimeIso;
  const baseStyle = calendarSpanStyle(item.block.startTimeIso, itemEndIso, calendarBounds);
  if (item.laneCount === 1) return baseStyle;

  const gapPercent = 1;
  const availableWidth = 100 - gapPercent * (item.laneCount - 1);
  const laneWidth = availableWidth / item.laneCount;
  return {
    ...baseStyle,
    left: `calc(0.75rem + ${item.laneIndex * (laneWidth + gapPercent)}%)`,
    width: `calc(${laneWidth}% - 0.75rem)`,
    right: "auto",
  };
}

export function calendarItemStyleResolved(
  item: CalendarItem,
  calendarBounds: CalendarBoundsRect,
  calendarResize: CalendarResizeState,
  calendarMoveDrag: CalendarMoveDragState,
): CSSProperties {
  const base = calendarItemStyle(item, calendarBounds);
  if (
    calendarResize
    && calendarResize.blockId === item.block.id
    && (item.block.blockType === "fixed_event" || item.block.blockType === "recurring_event")
  ) {
    const gridHeightPx = (calendarBounds.totalMinutes / 60) * HOUR_HEIGHT_PX;
    const startMinute = minutesFromDayStart(item.block.startTimeIso) - calendarBounds.startHour * 60;
    const durationMinutes = Math.max(
      5,
      (new Date(calendarResize.previewEndIso).getTime() - new Date(item.block.startTimeIso).getTime()) / 60_000,
    );
    const y0 = (startMinute / calendarBounds.totalMinutes) * gridHeightPx;
    const y1 = ((startMinute + durationMinutes) / calendarBounds.totalMinutes) * gridHeightPx;
    const gap = CALENDAR_VERTICAL_GAP_PX;
    const topPx = y0 + gap / 2;
    const heightPx = Math.max(y1 - y0 - gap, 10);
    return {
      ...base,
      top: `${(topPx / gridHeightPx) * 100}%`,
      height: `${(heightPx / gridHeightPx) * 100}%`,
    };
  }
  if (calendarMoveDrag?.itemId === item.id && calendarMoveDrag.previewDeltaMinutes !== 0) {
    const gridHeightPx = (calendarBounds.totalMinutes / 60) * HOUR_HEIGHT_PX;
    const landedDeltaMin =
      (new Date(movedStartIso(item.block.startTimeIso, calendarMoveDrag.previewDeltaMinutes, itemSpanMinutes(item))).getTime()
        - new Date(item.block.startTimeIso).getTime()) / 60_000;
    const ty = (landedDeltaMin / calendarBounds.totalMinutes) * gridHeightPx;
    return { ...base, transform: `translateY(${ty}px)`, zIndex: 15, cursor: "grabbing" };
  }
  return base;
}

export function itemSpanMinutes(item: CalendarItem): number {
  const endIso = item.breakBlock?.endTimeIso ?? item.block.endTimeIso;
  return (new Date(endIso).getTime() - new Date(item.block.startTimeIso).getTime()) / 60_000;
}

/** Start after moving by `deltaMinutes`, on the 5-minute grid and kept within the planner day (no wrap). */
export function movedStartIso(blockStartIso: string, deltaMinutes: number, spanMinutes: number): string {
  const dayStartMs = new Date(`${PLANNER_DATE_ISO}T00:00:00`).getTime();
  const next = new Date(dayStartMs);
  next.setDate(next.getDate() + 1);
  const latestStartMs = Math.floor((next.getTime() - spanMinutes * 60_000) / FIVE_MIN_MS) * FIVE_MIN_MS;
  const wanted = roundToFiveMinutes(new Date(blockStartIso).getTime() + deltaMinutes * 60_000);
  return new Date(Math.max(dayStartMs, Math.min(wanted, latestStartMs))).toISOString();
}

export function clampResizeEndIso(startIso: string, candidateEndIso: string): string {
  const startMs = new Date(startIso).getTime();
  const rounded = roundToFiveMinutes(new Date(candidateEndIso).getTime());
  const opts = eventEndTimeOptions(timeInputFromIso(startIso));
  const minMs = startMs + MIN_EVENT_DURATION_MIN * 60_000;
  const maxMs = opts.length > 0 ? new Date(isoAtPlannerDayTime(opts[opts.length - 1]!)).getTime() : Infinity;
  return new Date(Math.min(Math.max(rounded, minMs), Math.max(maxMs, minMs))).toISOString();
}

export function previewTimeRange(
  item: CalendarItem,
  move: CalendarMoveDragState,
  resize: CalendarResizeState,
): { startIso: string; endIso: string } {
  const { startTimeIso, endTimeIso } = item.block;
  if (resize && resize.blockId === item.block.id) {
    return { startIso: startTimeIso, endIso: resize.previewEndIso };
  }
  if (move && move.itemId === item.id) {
    const startIso = movedStartIso(startTimeIso, move.previewDeltaMinutes, itemSpanMinutes(item));
    const durMs = new Date(endTimeIso).getTime() - new Date(startTimeIso).getTime();
    return { startIso, endIso: new Date(new Date(startIso).getTime() + durMs).toISOString() };
  }
  return { startIso: startTimeIso, endIso: endTimeIso };
}
