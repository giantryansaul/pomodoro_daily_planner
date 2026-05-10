import { useState } from "react";
import { minuteDeltaFromDragDy } from "../calendar";
import { blockEndMs } from "../blocks";
import { clampResizeEndIso, type CalendarResizeState } from "../calendarItemLayout";
import type { CalendarBoundsRect } from "../types";
import type { ScheduleBlock as Block } from "../../types";
import { MAX_EVENT_DURATION_MIN, MIN_EVENT_DURATION_MIN } from "../constants";

export type UseCalendarEventResizeArgs = {
  calendarGridRef: React.RefObject<HTMLDivElement | null>;
  calendarBounds: CalendarBoundsRect;
  disabled: boolean;
  onCommitEventResize: (block: Block, finalEndIso: string) => Promise<void>;
};

export type UseCalendarEventResizeResult = {
  calendarResize: CalendarResizeState;
  beginCalendarEventResize: (event: React.PointerEvent, block: Block) => void;
  clearResize: () => void;
};

export function useCalendarEventResize({
  calendarGridRef,
  calendarBounds,
  disabled,
  onCommitEventResize,
}: UseCalendarEventResizeArgs): UseCalendarEventResizeResult {
  const [calendarResize, setCalendarResize] = useState<CalendarResizeState>(null);

  function clearResize(): void {
    setCalendarResize(null);
  }

  function beginCalendarEventResize(event: React.PointerEvent, block: Block): void {
    if (disabled) return;
    if (block.blockType !== "fixed_event" && block.blockType !== "recurring_event") return;
    event.preventDefault();
    event.stopPropagation();
    const startY = event.clientY;
    const pointerId = event.pointerId;
    const originEndIso = block.endTimeIso;

    function onMove(ev: PointerEvent): void {
      if (ev.pointerId !== pointerId) return;
      const dy = ev.clientY - startY;
      const rect = calendarGridRef.current?.getBoundingClientRect();
      if (!rect) return;
      const deltaMin = minuteDeltaFromDragDy(dy, rect.height, calendarBounds);
      const candEnd = new Date(blockEndMs(block) + deltaMin * 60_000).toISOString();
      const snapped = clampResizeEndIso(block.startTimeIso, candEnd);
      setCalendarResize({
        pointerId,
        blockId: block.id,
        startClientY: startY,
        previewEndIso: snapped,
      });
    }

    async function onUp(ev: PointerEvent): Promise<void> {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const rect = calendarGridRef.current?.getBoundingClientRect();
      const dy = ev.clientY - startY;
      const deltaMin = rect ? minuteDeltaFromDragDy(dy, rect.height, calendarBounds) : 0;
      const candEnd = new Date(blockEndMs(block) + deltaMin * 60_000).toISOString();
      const finalEnd = clampResizeEndIso(block.startTimeIso, candEnd);
      setCalendarResize(null);
      const durMin =
        (new Date(finalEnd).getTime() - new Date(block.startTimeIso).getTime()) / 60_000;
      if (durMin >= MIN_EVENT_DURATION_MIN && durMin <= MAX_EVENT_DURATION_MIN && finalEnd !== originEndIso) {
        await onCommitEventResize(block, finalEnd);
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    setCalendarResize({
      pointerId,
      blockId: block.id,
      startClientY: startY,
      previewEndIso: originEndIso,
    });
  }

  return {
    calendarResize,
    beginCalendarEventResize,
    clearResize,
  };
}

