import { useState } from "react";
import { minuteDeltaFromDragDy } from "../calendar";
import type { CalendarMoveDragState } from "../calendarItemLayout";
import type { CalendarBoundsRect, CalendarItem } from "../types";

export type UseCalendarMoveDragArgs = {
  calendarGridRef: React.RefObject<HTMLDivElement | null>;
  calendarBounds: CalendarBoundsRect;
  disabled: boolean;
  onCommitCalendarMove: (item: CalendarItem, deltaMinutes: number) => Promise<void>;
};

export type UseCalendarMoveDragResult = {
  calendarMoveDrag: CalendarMoveDragState;
  beginCalendarBlockMove: (event: React.PointerEvent, item: CalendarItem) => void;
  clearMoveDrag: () => void;
};

export function useCalendarMoveDrag({
  calendarGridRef,
  calendarBounds,
  disabled,
  onCommitCalendarMove,
}: UseCalendarMoveDragArgs): UseCalendarMoveDragResult {
  const [calendarMoveDrag, setCalendarMoveDrag] = useState<CalendarMoveDragState>(null);

  function clearMoveDrag(): void {
    setCalendarMoveDrag(null);
  }

  function beginCalendarBlockMove(event: React.PointerEvent, item: CalendarItem): void {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const startY = event.clientY;
    const pointerId = event.pointerId;

    function onMove(ev: PointerEvent): void {
      if (ev.pointerId !== pointerId) return;
      const dy = ev.clientY - startY;
      const rect = calendarGridRef.current?.getBoundingClientRect();
      if (!rect) return;
      const deltaMin = minuteDeltaFromDragDy(dy, rect.height, calendarBounds);
      const snapped = Math.round(deltaMin / 5) * 5;
      setCalendarMoveDrag({
        pointerId,
        itemId: item.id,
        startClientY: startY,
        previewDeltaMinutes: snapped,
      });
    }

    async function onUp(ev: PointerEvent): Promise<void> {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const rect = calendarGridRef.current?.getBoundingClientRect();
      const dy = ev.clientY - startY;
      const deltaMin = rect ? Math.round(minuteDeltaFromDragDy(dy, rect.height, calendarBounds) / 5) * 5 : 0;
      setCalendarMoveDrag(null);
      if (deltaMin !== 0) {
        await onCommitCalendarMove(item, deltaMin);
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    setCalendarMoveDrag({
      pointerId,
      itemId: item.id,
      startClientY: startY,
      previewDeltaMinutes: 0,
    });
  }

  return {
    calendarMoveDrag,
    beginCalendarBlockMove,
    clearMoveDrag,
  };
}

