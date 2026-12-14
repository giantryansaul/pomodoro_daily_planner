import type { ScheduleBlock, TaskStatus } from "../types";
import type { TaskInput } from "./types";

export type PlacementState = "not_placed" | "partial" | "placed" | "completed";
export type PlacementStatus = { state: PlacementState; placed: number; total: number };

export function taskPlacementStatus(
  task: { estimatedPomodoros?: number | null; status?: TaskStatus },
  focusBlockCount: number,
): PlacementStatus {
  const total = Math.max(1, task.estimatedPomodoros ?? 1);
  const placed = Math.min(focusBlockCount, total);
  if (task.status === "completed") return { state: "completed", placed, total };
  if (placed === 0) return { state: "not_placed", placed, total };
  if (placed < total) return { state: "partial", placed, total };
  return { state: "placed", placed, total };
}

export function placementLabel(status: PlacementStatus): string | null {
  if (status.state === "not_placed") return "Not on calendar";
  if (status.state === "partial") return `${status.placed} of ${status.total} on calendar`;
  return null;
}

/** Focus blocks of any status per task; breaks and recurring blocks are left out. */
export function focusBlockCountsByTaskId(timeline: ScheduleBlock[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const block of timeline) {
    if (block.blockType !== "focus" || !block.sourceTaskId || block.sourceDailyRecurringId) continue;
    counts.set(block.sourceTaskId, (counts.get(block.sourceTaskId) ?? 0) + 1);
  }
  return counts;
}

export function firstTaskWithRoom(tasks: TaskInput[], counts: Map<string, number>): TaskInput | null {
  for (const task of tasks) {
    if (!task.serverId) continue;
    const { state } = taskPlacementStatus(task, counts.get(task.serverId) ?? 0);
    if (state === "not_placed" || state === "partial") return task;
  }
  return null;
}
