import { pointerToStartMs } from "../calendar";
import { placePomodoros, type BusyRange, type PlacedPomodoro } from "../placement";
import type { CalendarBoundsRect } from "../types";

/** Where a task dragged from the list would land; `startMs` is the snapped pointer time it was computed from. */
export type ListDragPreview = { startMs: number; placed: PlacedPomodoro[]; unplacedCount: number };

/** The preview for a pointer at `startMs` (`null` when off the grid), using the store's spill rule. */
export function listTaskDropPreview(input: {
  startMs: number | null;
  remaining: number;
  busy: BusyRange[];
  dayEndMs: number;
}): ListDragPreview | null {
  if (input.startMs == null) return null;
  const { placed, unplacedCount } = placePomodoros({
    startMs: input.startMs,
    count: input.remaining,
    busy: input.busy,
    dayEndMs: input.dayEndMs,
  });
  return { startMs: input.startMs, placed, unplacedCount };
}

/**
 * The preview for a pointer at client coordinates over the grid's current rect (`null` beside, above or
 * below the grid, or with no grid). Called on pointer moves and, with the last pointer position, on scrolls,
 * since scrolling moves the grid under a still pointer.
 */
export function listTaskPreviewAtPointer(input: {
  pointer: { clientX: number; clientY: number };
  gridRect: { left: number; right: number; top: number; height: number } | null;
  bounds: CalendarBoundsRect;
  dateIso: string;
  remaining: number;
  busy: BusyRange[];
  dayEndMs: number;
}): ListDragPreview | null {
  const { pointer, gridRect } = input;
  if (!gridRect || pointer.clientX < gridRect.left || pointer.clientX > gridRect.right) return null;
  return listTaskDropPreview({
    startMs: pointerToStartMs(pointer.clientY, gridRect, input.bounds, input.dateIso),
    remaining: input.remaining,
    busy: input.busy,
    dayEndMs: input.dayEndMs,
  });
}

/**
 * The start to hand `dayStore.placeTask` on drop: the preview's own start, so the store runs the
 * same `placePomodoros` call. `null` (cancel) when off the grid or when nothing would be placed.
 */
export function listTaskDropStartIso(preview: ListDragPreview | null): string | null {
  if (!preview || preview.placed.length === 0) return null;
  return new Date(preview.startMs).toISOString();
}
