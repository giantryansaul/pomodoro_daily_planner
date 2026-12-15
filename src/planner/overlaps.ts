import type { ScheduleBlock } from "../types";
import { blockStartMs } from "./blocks";
import type { TimelineConflict } from "./calendar";
import { busyRangesFromTimeline, ceilToFiveMinutes, placePomodoros } from "./placement";
import type { CalendarItem } from "./types";

export type FocusSessionMove = { blockId: string; startTimeIso: string };

/** A task (one-off or recurring) with pomodoros that overlap something, and the ways to clear that. */
export type OverlappingTask = {
  key: string;
  label: string;
  /** Its first overlapping pomodoro, to scroll to. */
  itemId: string;
  /** Labels of what it overlaps; empty when only its own pomodoros overlap each other. */
  overlapsWith: string[];
  /** Puts every overlapping pomodoro in free time. Empty when there is no room or nothing left to move. */
  moves: FocusSessionMove[];
  /** The one-off task to take off the calendar. `null` for a recurring task, which would be laid out again. */
  removableTaskId: string | null;
};

function sourceKey(block: ScheduleBlock): string {
  return block.sourceTaskId ?? block.sourceDailyRecurringId ?? block.id;
}

/**
 * Where the overlapping pomodoros would go: the first free time after the overlap that is not already past.
 * When that leaves no room before the day end (always so once the day is over), any free time after the overlap.
 */
function movesToFreeTime(
  sessions: CalendarItem[],
  day: { timeline: ScheduleBlock[]; nowMs: number; dayEndMs: number },
): FocusSessionMove[] {
  if (sessions.length === 0) return [];
  const ownBlockIds = new Set(sessions.flatMap((item) => [item.block.id, ...(item.breakBlock ? [item.breakBlock.id] : [])]));
  const busy = busyRangesFromTimeline(day.timeline, ownBlockIds);
  const overlapStartMs = blockStartMs(sessions[0].block);
  for (const startMs of [Math.max(overlapStartMs, ceilToFiveMinutes(day.nowMs)), overlapStartMs]) {
    const { placed, unplacedCount } = placePomodoros({ startMs, count: sessions.length, busy, dayEndMs: day.dayEndMs });
    if (unplacedCount > 0) continue;
    return sessions
      .map(({ block }, index) => ({ block, startMs: placed[index].focusStartMs }))
      .filter(({ block, startMs: nextMs }) => nextMs !== blockStartMs(block))
      .map(({ block, startMs: nextMs }) => ({ blockId: block.id, startTimeIso: new Date(nextMs).toISOString() }));
  }
  return [];
}

/** Groups the day's overlaps by task, earliest first, so a task that overlaps several things is listed once. */
export function overlappingTasks({
  conflicts,
  ...day
}: {
  conflicts: TimelineConflict[];
  timeline: ScheduleBlock[];
  nowMs: number;
  dayEndMs: number;
}): OverlappingTask[] {
  const tasks = new Map<string, { sessions: Map<string, CalendarItem>; others: Map<string, string> }>();
  for (const { item, other } of conflicts) {
    if (!other) continue;
    for (const [session, against] of [[item, other], [other, item]]) {
      if (session.kind !== "focus-session") continue;
      const key = sourceKey(session.block);
      const task = tasks.get(key) ?? { sessions: new Map(), others: new Map() };
      task.sessions.set(session.id, session);
      const againstKey = against.kind === "focus-session" ? sourceKey(against.block) : against.id;
      if (againstKey !== key) task.others.set(againstKey, against.block.label);
      tasks.set(key, task);
    }
  }

  return [...tasks]
    .map(([key, { sessions, others }]) => {
      const ordered = [...sessions.values()].sort((a, b) => blockStartMs(a.block) - blockStartMs(b.block));
      const planned = ordered.filter((session) => session.block.status !== "completed");
      const first = ordered[0];
      return {
        startMs: blockStartMs(first.block),
        task: {
          key,
          label: first.block.label,
          itemId: first.id,
          overlapsWith: [...others.values()],
          moves: movesToFreeTime(planned, day),
          removableTaskId: planned.length > 0 ? first.block.sourceTaskId : null,
        },
      };
    })
    .sort((a, b) => a.startMs - b.startMs)
    .map(({ task }) => task);
}
