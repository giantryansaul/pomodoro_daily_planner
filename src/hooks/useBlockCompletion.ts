import { useCallback } from "react";
import { dayStore } from "../dayStore";
import { isNonPomodoroTimelineBlock, sortByStartTime } from "../planner/blocks";
import { PLANNER_DATE_ISO } from "../planner/constants";
import { normalizeRecurring } from "../planner/recurring";
import { runSession } from "../planner/timerSession";
import type { RecurringItemTimed } from "../planner/types";
import type { ScheduleBlock as Block, TimerSession } from "../types";

export type UseBlockCompletionArgs = {
  orderedTimeline: Block[];
  setRecurring: React.Dispatch<React.SetStateAction<RecurringItemTimed[]>>;
  setTimeline: React.Dispatch<React.SetStateAction<Block[]>>;
  timer: TimerSession | null;
  setTimer: React.Dispatch<React.SetStateAction<TimerSession | null>>;
  refreshTasksFromStore: () => Promise<void>;
  refreshTimelineAndRelated: (setTimer: React.Dispatch<React.SetStateAction<TimerSession | null>>) => Promise<void>;
};

export type UseBlockCompletionResult = {
  /** Marks a block completed. If the timer was on it, the next unfinished block starts, or the timer ends. */
  completeBlock: (blockId: string) => Promise<void>;
  /** Completes the block `session` was running once its time is up. */
  completeTimedOutBlock: (session: TimerSession) => Promise<void>;
};

export function useBlockCompletion({
  orderedTimeline,
  setRecurring,
  setTimeline,
  timer,
  setTimer,
  refreshTasksFromStore,
  refreshTimelineAndRelated,
}: UseBlockCompletionArgs): UseBlockCompletionResult {
  const completeBlock = useCallback(async (blockId: string): Promise<void> => {
    if (!orderedTimeline.some((block) => block.id === blockId)) return;
    await dayStore.markBlockCompleted(PLANNER_DATE_ISO, blockId);
    await refreshTasksFromStore();
    const [timelineData, recurringData, timerData] = await Promise.all([
      dayStore.getTimeline(PLANNER_DATE_ISO),
      dayStore.getRecurring(PLANNER_DATE_ISO),
      dayStore.getTimerSession(PLANNER_DATE_ISO),
    ]);
    const refreshed = sortByStartTime(timelineData.blocks);
    setTimeline(refreshed);
    setRecurring(normalizeRecurring(recurringData.recurring));

    let session = timerData.session;
    if (timer && timer.activeBlockId === blockId) {
      const currentIndex = refreshed.findIndex((block) => block.id === blockId);
      const nextBlock = refreshed
        .slice(currentIndex + 1)
        .find((block) => !isNonPomodoroTimelineBlock(block) && block.status !== "completed");
      session = nextBlock
        ? runSession(timerData.session, nextBlock.id, Date.now())
        : { ...timerData.session, activeBlockId: null, state: "completed", startedAt: null, elapsedSeconds: 0 };
      await dayStore.upsertTimerSession(PLANNER_DATE_ISO, session);
    }
    setTimer(session);
  }, [orderedTimeline, refreshTasksFromStore, setRecurring, setTimeline, setTimer, timer]);

  const completeTimedOutBlock = useCallback(async (session: TimerSession): Promise<void> => {
    if (!session.activeBlockId) return;
    const { session: saved } = await dayStore.getTimerSession(PLANNER_DATE_ISO);
    // Another tab has paused the timer or moved it on since: show that instead of overwriting it.
    if (saved.activeBlockId !== session.activeBlockId || saved.startedAt !== session.startedAt) {
      await Promise.all([refreshTasksFromStore(), refreshTimelineAndRelated(setTimer)]);
      return;
    }
    await completeBlock(session.activeBlockId);
  }, [completeBlock, refreshTasksFromStore, refreshTimelineAndRelated, setTimer]);

  return { completeBlock, completeTimedOutBlock };
}
