import { FOCUS_SESSION_MINUTES } from "./placement";

export type NextOpenSlotBand = { startIso: string; endIso: string; taskId: string; taskTitle: string };

/**
 * The band marking where the next task would go: it starts at the open slot and covers one pomodoro (30 minutes),
 * or less if the gap is shorter. `null` unless there is both a slot and a task still needing placement.
 */
export function nextOpenSlotBand(
  slot: { startMs: number; endMs: number } | null,
  task: { serverId?: string; title: string } | null,
): NextOpenSlotBand | null {
  if (!slot || !task?.serverId) return null;
  const endMs = Math.min(slot.endMs, slot.startMs + FOCUS_SESSION_MINUTES * 60_000);
  return {
    startIso: new Date(slot.startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
    taskId: task.serverId,
    taskTitle: task.title,
  };
}

/**
 * Where a keyboard activation of a task's drag handle places the task: the next open slot's start, the same
 * start the band's click uses. A click with `detail` 0 comes from Enter or Space; a mouse click (`detail` 1 or
 * more) ends a pointer drag, which handles its own drop. `null` means do nothing.
 */
export function keyboardPlacementStartIso(clickDetail: number, slot: { startMs: number } | null): string | null {
  if (clickDetail !== 0 || !slot) return null;
  return new Date(slot.startMs).toISOString();
}
