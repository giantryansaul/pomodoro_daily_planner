import { useEffect, useRef, useState } from "react";
import type { ScheduleBlock } from "../../types";
import { busyRangesFromTimeline } from "../placement";
import type { CalendarBoundsRect } from "../types";
import { listTaskDropStartIso, listTaskPreviewAtPointer, type ListDragPreview } from "./listTaskDrop";

export type { ListDragPreview } from "./listTaskDrop";

export type ListDragState = {
  taskId: string;
  title: string;
  remaining: number;
  /** Where the task's pomodoros would land; `null` while the pointer is off the calendar grid. */
  preview: ListDragPreview | null;
} | null;

export type ListDragTask = { taskId: string; title: string; remaining: number };

export type UseListTaskDragArgs = {
  calendarGridRef: React.RefObject<HTMLDivElement | null>;
  calendarBounds: CalendarBoundsRect;
  timeline: ScheduleBlock[];
  dateIso: string;
  dayEndIso: string;
  onDrop: (taskId: string, startIso: string) => void | Promise<void>;
};

export type UseListTaskDragResult = {
  listDrag: ListDragState;
  beginListTaskDrag: (event: React.PointerEvent, task: ListDragTask) => void;
};

const DRAGGING_DOCUMENT_CLASS = "is-list-task-dragging";

/**
 * Drags a task from the list onto the calendar. While the pointer is over the grid, `preview` shows
 * where each remaining pomodoro would land (same spill rule as `dayStore.placeTask`); releasing there
 * calls `onDrop` with the snapped pointer start, so the store repeats the preview's computation. Releasing elsewhere, or pressing Escape, cancels.
 * Scrolling mid-drag moves the grid under a still pointer, so the preview is recomputed from the last pointer position on scroll too.
 */
export function useListTaskDrag({
  calendarGridRef,
  calendarBounds,
  timeline,
  dateIso,
  dayEndIso,
  onDrop,
}: UseListTaskDragArgs): UseListTaskDragResult {
  const [listDrag, setListDrag] = useState<ListDragState>(null);
  const stopDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopDragRef.current?.(), []);

  function previewAt(clientX: number, clientY: number, remaining: number): ListDragPreview | null {
    return listTaskPreviewAtPointer({
      pointer: { clientX, clientY },
      gridRect: calendarGridRef.current?.getBoundingClientRect() ?? null,
      bounds: calendarBounds,
      dateIso,
      remaining,
      busy: busyRangesFromTimeline(timeline),
      dayEndMs: new Date(dayEndIso).getTime(),
    });
  }

  function beginListTaskDrag(event: React.PointerEvent, task: ListDragTask): void {
    if (task.remaining <= 0 || event.button !== 0) return;
    // Keeps the browser from selecting text or starting a native drag.
    event.preventDefault();
    event.stopPropagation();
    stopDragRef.current?.();
    const pointerId = event.pointerId;
    let lastPointer = { clientX: event.clientX, clientY: event.clientY };

    function stop(): void {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
      document.documentElement.classList.remove(DRAGGING_DOCUMENT_CLASS);
      stopDragRef.current = null;
    }

    function cancel(): void {
      stop();
      setListDrag(null);
    }

    function onMove(ev: PointerEvent): void {
      if (ev.pointerId !== pointerId) return;
      lastPointer = { clientX: ev.clientX, clientY: ev.clientY };
      const preview = previewAt(ev.clientX, ev.clientY, task.remaining);
      setListDrag({ ...task, preview });
    }

    function onScroll(): void {
      const preview = previewAt(lastPointer.clientX, lastPointer.clientY, task.remaining);
      setListDrag({ ...task, preview });
    }

    function onUp(ev: PointerEvent): void {
      if (ev.pointerId !== pointerId) return;
      const startIso = listTaskDropStartIso(previewAt(ev.clientX, ev.clientY, task.remaining));
      cancel();
      if (startIso) void onDrop(task.taskId, startIso);
    }

    function onCancel(ev: PointerEvent): void {
      if (ev.pointerId === pointerId) cancel();
    }

    function onKeyDown(ev: KeyboardEvent): void {
      if (ev.key === "Escape") cancel();
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown);
    // Capture, so a scroll of any scrolling ancestor (not only the window) reaches it.
    window.addEventListener("scroll", onScroll, true);
    document.documentElement.classList.add(DRAGGING_DOCUMENT_CLASS);
    stopDragRef.current = stop;
    setListDrag({ ...task, preview: null });
  }

  return { listDrag, beginListTaskDrag };
}
