import type { CSSProperties } from "react";
import { CALENDAR_VERTICAL_GAP_PX, HOUR_HEIGHT_PX } from "./constants";
import type { CalendarBoundsRect, CalendarItem } from "./types";
import { MIN_EVENT_DURATION_MIN } from "./constants";
import { roundToFiveMinutes } from "./placement";
import { eventEndTimeOptions, isoAtPlannerDayTime, minutesFromDayStart, timeInputFromIso } from "./time";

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

export function calendarItemStyle(item: CalendarItem, calendarBounds: CalendarBoundsRect): CSSProperties {
  const gridHeightPx = (calendarBounds.totalMinutes / 60) * HOUR_HEIGHT_PX;
  const itemEndIso = item.breakBlock?.endTimeIso ?? item.block.endTimeIso;
  const startMinute = minutesFromDayStart(item.block.startTimeIso) - calendarBounds.startHour * 60;
  const durationMinutes = Math.max(5, (new Date(itemEndIso).getTime() - new Date(item.block.startTimeIso).getTime()) / 60_000);
  const y0 = (startMinute / calendarBounds.totalMinutes) * gridHeightPx;
  const y1 = ((startMinute + durationMinutes) / calendarBounds.totalMinutes) * gridHeightPx;
  const gap = CALENDAR_VERTICAL_GAP_PX;
  const topPx = y0 + gap / 2;
  const heightPx = Math.max(y1 - y0 - gap, 10);
  const baseStyle: CSSProperties = {
    top: `${(topPx / gridHeightPx) * 100}%`,
    height: `${(heightPx / gridHeightPx) * 100}%`,
  };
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
      (new Date(movedStartIso(item.block.startTimeIso, calendarMoveDrag.previewDeltaMinutes)).getTime()
        - new Date(item.block.startTimeIso).getTime()) / 60_000;
    const ty = (landedDeltaMin / calendarBounds.totalMinutes) * gridHeightPx;
    return { ...base, transform: `translateY(${ty}px)`, zIndex: 15, cursor: "grabbing" };
  }
  return base;
}

export function movedStartIso(blockStartIso: string, deltaMinutes: number): string {
  return new Date(roundToFiveMinutes(new Date(blockStartIso).getTime() + deltaMinutes * 60_000)).toISOString();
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
    const startIso = movedStartIso(startTimeIso, move.previewDeltaMinutes);
    const durMs = new Date(endTimeIso).getTime() - new Date(startTimeIso).getTime();
    return { startIso, endIso: new Date(new Date(startIso).getTime() + durMs).toISOString() };
  }
  return { startIso: startTimeIso, endIso: endTimeIso };
}
