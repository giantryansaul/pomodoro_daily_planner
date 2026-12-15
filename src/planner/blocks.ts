import type { ScheduleBlock as Block } from "../types";

export function sortByStartTime<T extends { startTimeIso: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime());
}

export function pomodoroSessionContext(
  ordered: Block[],
  anchor: Block | undefined,
): { title: string; current: number; total: number } | null {
  if (!anchor) return null;
  let focusBlock: Block | undefined;
  if (anchor.blockType === "break") {
    const breakIndex = ordered.findIndex((block) => block.id === anchor.id);
    if (breakIndex === -1) return null;
    for (let i = breakIndex - 1; i >= 0; i -= 1) {
      const candidate = ordered[i];
      if (candidate.blockType === "focus" && candidate.endTimeIso === anchor.startTimeIso) {
        focusBlock = candidate;
        break;
      }
    }
  } else if (anchor.blockType === "focus") {
    focusBlock = anchor;
  } else {
    return null;
  }
  if (!focusBlock) return null;
  const { sourceTaskId, sourceDailyRecurringId } = focusBlock;
  if (!sourceTaskId && !sourceDailyRecurringId) return null;
  const focuses = ordered.filter(
    (block) =>
      block.blockType === "focus"
      && (sourceTaskId ? block.sourceTaskId === sourceTaskId : block.sourceDailyRecurringId === sourceDailyRecurringId),
  );
  if (focuses.length === 0) return null;
  const current = focuses.findIndex((block) => block.id === focusBlock!.id) + 1;
  return { title: focusBlock.label, current, total: focuses.length };
}

export function durationInSeconds(block?: Block): number {
  if (!block) return 0;
  return Math.max(0, Math.floor((new Date(block.endTimeIso).getTime() - new Date(block.startTimeIso).getTime()) / 1000));
}

/** Calendar-style blocks that are not driven by the pomodoro timer. */
export function isNonPomodoroTimelineBlock(block: Block): boolean {
  return block.blockType === "fixed_event" || block.blockType === "recurring_event";
}

export function blockClass(block: Block): string {
  let blockTypeClass: string;
  if (block.blockType === "fixed_event") {
    blockTypeClass = "calendar-block-event";
  } else if (block.blockType === "recurring_event") {
    blockTypeClass = "calendar-block-recurring";
  } else if (block.blockType === "focus" && block.sourceDailyRecurringId) {
    blockTypeClass = "calendar-block-recurring-focus";
  } else {
    blockTypeClass = `calendar-block-${block.blockType}`;
  }
  return `calendar-block ${blockTypeClass}${block.status === "completed" ? " completed" : ""}`;
}

export function blockStartMs(block: Block): number {
  return new Date(block.startTimeIso).getTime();
}

export function blockEndMs(block: Block): number {
  return new Date(block.endTimeIso).getTime();
}

export function blocksAreAdjacent(left: Block, right: Block): boolean {
  return blockEndMs(left) === blockStartMs(right);
}

export function rangesOverlap(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && startB < endA;
}

/** "Back to list" shows on a one-off task's pomodoro that is not done yet; it only takes planned pomodoros off. */
export function showsBackToList(block: Block): boolean {
  return (
    block.blockType === "focus"
    && Boolean(block.sourceTaskId)
    && !block.sourceDailyRecurringId
    && block.status !== "completed"
  );
}

/** Label of a calendar block's trash action: on a task's pomodoro it deletes the whole task, so it says so. */
export function calendarDeleteActionLabel(block: Block): "Delete task" | "Remove from calendar" {
  return block.blockType === "focus" && block.sourceTaskId ? "Delete task" : "Remove from calendar";
}
