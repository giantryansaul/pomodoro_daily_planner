import type { CSSProperties } from "react";
import { CALENDAR_VERTICAL_GAP_PX, HOUR_HEIGHT_PX } from "./constants";
import type { CalendarBoundsRect, CalendarItem } from "./types";
import { clampEventEndTime, eventEndTimeOptions, isoAtPlannerDayTime, minutesFromDayStart, timeInputFromIso } from "./time";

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
  if (item.kind !== "fixed_event" || item.laneCount === 1) return baseStyle;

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
    const ty = (calendarMoveDrag.previewDeltaMinutes / calendarBounds.totalMinutes) * gridHeightPx;
    return { ...base, transform: `translateY(${ty}px)`, zIndex: 15, cursor: "grabbing" };
  }
  return base;
}

export function clampResizeEndIso(startIso: string, candidateEndIso: string): string {
  const startH = timeInputFromIso(startIso);
  const opts = eventEndTimeOptions(startH);
  if (opts.length === 0) return candidateEndIso;
  const candMs = new Date(candidateEndIso).getTime();
  let best = opts[0]!;
  let bestDiff = Infinity;
  for (const o of opts) {
    const om = new Date(isoAtPlannerDayTime(o)).getTime();
    const d = Math.abs(om - candMs);
    if (d < bestDiff) {
      bestDiff = d;
      best = o;
    }
  }
  return isoAtPlannerDayTime(clampEventEndTime(startH, best));
}
