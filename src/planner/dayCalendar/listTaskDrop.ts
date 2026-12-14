import { placePomodoros, type BusyRange, type PlacedPomodoro } from "../placement";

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
 * The start to hand `dayStore.placeTask` on drop: the preview's own start, so the store runs the
 * same `placePomodoros` call. `null` (cancel) when off the grid or when nothing would be placed.
 */
export function listTaskDropStartIso(preview: ListDragPreview | null): string | null {
  if (!preview || preview.placed.length === 0) return null;
  return new Date(preview.startMs).toISOString();
}
