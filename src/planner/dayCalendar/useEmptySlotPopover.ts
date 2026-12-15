import { useEffect, useMemo, useRef, useState } from "react";
import { emptySlotBandLayout, halfHourSliceStartMin, isSliceFreeOfItems, minutesOfDayFromGridY } from "../calendar";
import type { CalendarBoundsRect, CalendarItem } from "../types";
import { formatMinutesToHhmm } from "../time";

export type EmptySlotPopoverState = { sliceStartMin: number; startHhmm: string };

export type UseEmptySlotPopoverArgs = {
  calendarGridRef: React.RefObject<HTMLDivElement | null>;
  calendarBounds: CalendarBoundsRect;
  calendarItems: CalendarItem[];
  disabled: boolean;
};

export type UseEmptySlotPopoverResult = {
  emptySlotPopover: EmptySlotPopoverState | null;
  emptySlotBandMetrics: ReturnType<typeof emptySlotBandLayout> | null;
  handleCalendarGridPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  handleCalendarGridPointerLeave: () => void;
  dismissEmptySlotPopover: () => void;
};

export function useEmptySlotPopover({
  calendarGridRef,
  calendarBounds,
  calendarItems,
  disabled,
}: UseEmptySlotPopoverArgs): UseEmptySlotPopoverResult {
  const emptySlotHoverTimerRef = useRef<number | null>(null);
  const pendingEmptySlotRef = useRef<{ sliceStartMin: number; startHhmm: string } | null>(null);
  const [emptySlotPopover, setEmptySlotPopover] = useState<EmptySlotPopoverState | null>(null);

  const emptySlotBandMetrics = useMemo(
    () => (emptySlotPopover == null ? null : emptySlotBandLayout(emptySlotPopover.sliceStartMin, calendarBounds)),
    [calendarBounds, emptySlotPopover],
  );

  // Turning `disabled` on (an edit, a block drag, a drag from the list) drops any open or pending popover.
  if (disabled && emptySlotPopover != null) setEmptySlotPopover(null);

  useEffect(() => {
    if (!disabled) return;
    if (emptySlotHoverTimerRef.current) {
      window.clearTimeout(emptySlotHoverTimerRef.current);
      emptySlotHoverTimerRef.current = null;
    }
    pendingEmptySlotRef.current = null;
  }, [disabled]);

  function clearHoverTimer(): void {
    if (emptySlotHoverTimerRef.current) {
      window.clearTimeout(emptySlotHoverTimerRef.current);
      emptySlotHoverTimerRef.current = null;
    }
  }

  function handleCalendarGridPointerLeave(): void {
    clearHoverTimer();
    setEmptySlotPopover(null);
    pendingEmptySlotRef.current = null;
  }

  function dismissEmptySlotPopover(): void {
    clearHoverTimer();
    setEmptySlotPopover(null);
    pendingEmptySlotRef.current = null;
  }

  function handleCalendarGridPointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    if (disabled) return;
    const grid = calendarGridRef.current;
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    const y = event.clientY - rect.top;
    const rawMin = minutesOfDayFromGridY(y, rect.height, calendarBounds);
    const sliceStartMin = halfHourSliceStartMin(rawMin);
    const startHhmm = formatMinutesToHhmm(sliceStartMin);

    if (!isSliceFreeOfItems(sliceStartMin, calendarItems)) {
      clearHoverTimer();
      setEmptySlotPopover(null);
      pendingEmptySlotRef.current = null;
      return;
    }

    pendingEmptySlotRef.current = { sliceStartMin, startHhmm };
    clearHoverTimer();
    emptySlotHoverTimerRef.current = window.setTimeout(() => {
      const pending = pendingEmptySlotRef.current;
      if (pending) {
        setEmptySlotPopover({
          sliceStartMin: pending.sliceStartMin,
          startHhmm: pending.startHhmm,
        });
      }
      emptySlotHoverTimerRef.current = null;
    }, 70);
  }

  return {
    emptySlotPopover,
    emptySlotBandMetrics,
    handleCalendarGridPointerMove,
    handleCalendarGridPointerLeave,
    dismissEmptySlotPopover,
  };
}

