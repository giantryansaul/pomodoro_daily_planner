import { useCallback, useMemo } from "react";
import { dayStore } from "../dayStore";
import { PLANNER_DATE_ISO } from "../planner/constants";
import { askToNotify, showNotification } from "../notifications";
import { useTimerClock } from "./useTimerClock";
import { useTimeUp } from "./useTimeUp";
import {
  durationInSeconds,
  isNonPomodoroTimelineBlock,
  pomodoroSessionContext,
} from "../planner/blocks";
import { elapsedSecondsAt, pauseSession, runSession, timeUpAtMs } from "../planner/timerSession";
import type { TimerCardVariant } from "../planner/types";
import type { ScheduleBlock as Block, TimerSession } from "../types";

export type TimerUiState = {
  variant: TimerCardVariant;
  label: string;
  remainingSeconds: number;
  progressPercent: number;
  almostDone: boolean;
};

export type UseTimerControlsResult = {
  timer: TimerSession | null;
  timerUi: TimerUiState;
  startTimer: () => Promise<void>;
  togglePause: () => Promise<void>;
  resetPomodoroTimer: () => Promise<void>;
  goToNextBreak: () => Promise<void>;
  skipToNextFocus: () => Promise<void>;
  playBlock: (blockId: string) => Promise<void>;
  persistTimer: (next: TimerSession) => Promise<void>;
};

export type UseTimerControlsArgs = {
  orderedTimeline: Block[];
  timer: TimerSession | null;
  setTimer: React.Dispatch<React.SetStateAction<TimerSession | null>>;
  completeTimedOutBlock: (session: TimerSession) => Promise<void>;
};

export function useTimerControls({
  orderedTimeline,
  timer,
  setTimer,
  completeTimedOutBlock,
}: UseTimerControlsArgs): UseTimerControlsResult {
  const nowMs = useTimerClock(timer?.state === "running");

  const firstRunnableBlock = useMemo(
    () => orderedTimeline.find((block) => !isNonPomodoroTimelineBlock(block) && block.status !== "completed"),
    [orderedTimeline],
  );
  const activeBlock = useMemo(
    () => orderedTimeline.find((block) => block.id === timer?.activeBlockId),
    [orderedTimeline, timer?.activeBlockId],
  );
  const displayedBlock = activeBlock ?? firstRunnableBlock;

  const timerUi = useMemo((): TimerUiState => {
    const variant: TimerCardVariant = (() => {
      if (!displayedBlock) return "empty";
      if (displayedBlock.blockType === "focus" && displayedBlock.sourceDailyRecurringId) return "recurring_focus";
      return displayedBlock.blockType;
    })();

    const label = (() => {
      const ctx = pomodoroSessionContext(orderedTimeline, displayedBlock);
      if (ctx) return `${ctx.title} ${ctx.current} of ${ctx.total}`;
      return displayedBlock?.label ?? "No task ready";
    })();

    const displayedBlockDurationSeconds = durationInSeconds(displayedBlock);
    const displayedElapsedSeconds = activeBlock && timer ? elapsedSecondsAt(timer, nowMs) : 0;
    const remainingSeconds = Math.max(displayedBlockDurationSeconds - displayedElapsedSeconds, 0);
    const progressPercent =
      displayedBlockDurationSeconds > 0 ? Math.min((displayedElapsedSeconds / displayedBlockDurationSeconds) * 100, 100) : 0;
    const almostDone = displayedBlockDurationSeconds > 0 && remainingSeconds <= displayedBlockDurationSeconds * 0.2;

    return { variant, label, remainingSeconds, progressPercent, almostDone };
  }, [activeBlock, displayedBlock, nowMs, orderedTimeline, timer]);

  const activeTimeUpAtMs = timer && activeBlock ? timeUpAtMs(timer, durationInSeconds(activeBlock)) : null;
  const activeIsBreak = activeBlock?.blockType === "break";
  const activeLabel = timerUi.label;
  const handleTimeUp = useCallback((ranOutWhileOpen: boolean): void => {
    if (!timer) return;
    // Before completing the block, which moves the timer on to the next one.
    if (ranOutWhileOpen) {
      showNotification(
        activeIsBreak ? "Break time is up" : "Pomodoro time is up",
        activeLabel,
        `pomday-time-up-${activeTimeUpAtMs}`,
      );
    }
    void completeTimedOutBlock(timer);
  }, [activeIsBreak, activeLabel, activeTimeUpAtMs, completeTimedOutBlock, timer]);
  useTimeUp({ timeUpAtMs: activeTimeUpAtMs, nowMs, onTimeUp: handleTimeUp });

  async function persistTimer(next: TimerSession): Promise<void> {
    await dayStore.upsertTimerSession(PLANNER_DATE_ISO, next);
  }

  /** Sets the timer running on the user's click, which is also the moment a browser lets the app ask to notify. */
  async function startRun(next: TimerSession): Promise<void> {
    askToNotify();
    setTimer(next);
    await persistTimer(next);
  }

  async function playBlock(blockId: string): Promise<void> {
    if (!timer) return;
    await startRun(runSession(timer, blockId, Date.now()));
  }

  async function startTimer(): Promise<void> {
    if (!timer) return;
    if (timer.state === "paused" && timer.activeBlockId) {
      await startRun(runSession(timer, timer.activeBlockId, Date.now(), timer.elapsedSeconds));
      return;
    }
    if (timer.state === "running") return;

    const fromCalendar = timer.activeBlockId
      ? orderedTimeline.find(
          (block) =>
            block.id === timer.activeBlockId
            && !isNonPomodoroTimelineBlock(block)
            && block.status !== "completed",
        )
      : undefined;
    const targetBlock =
      fromCalendar
      ?? orderedTimeline.find((block) => !isNonPomodoroTimelineBlock(block) && block.status !== "completed");
    if (!targetBlock) return;

    const keepElapsed =
      timer.state === "idle" && timer.activeBlockId === targetBlock.id && timer.elapsedSeconds > 0;
    await startRun(runSession(timer, targetBlock.id, Date.now(), keepElapsed ? timer.elapsedSeconds : 0));
  }

  async function togglePause(): Promise<void> {
    if (!timer || timer.state !== "running") return;
    const next = pauseSession(timer, Date.now());
    setTimer(next);
    await persistTimer(next);
  }

  async function skipToNextFocus(): Promise<void> {
    if (!timer || !timer.activeBlockId) return;
    const currentIndex = orderedTimeline.findIndex((block) => block.id === timer.activeBlockId);
    const nextFocus = orderedTimeline
      .slice(currentIndex + 1)
      .find((block) => block.blockType === "focus" && block.status !== "completed");
    const next: TimerSession = nextFocus
      ? runSession(timer, nextFocus.id, Date.now())
      : { ...timer, activeBlockId: null, state: "completed", startedAt: null, elapsedSeconds: 0 };
    setTimer(next);
    await persistTimer(next);
  }

  async function goToNextBreak(): Promise<void> {
    if (!timer) return;
    const idx = orderedTimeline.findIndex((block) => block.id === timer.activeBlockId);
    const startSearch = idx === -1 ? 0 : idx + 1;
    const nextBreak = orderedTimeline
      .slice(startSearch)
      .find((block) => block.blockType === "break" && block.status !== "completed");
    if (!nextBreak) return;
    await playBlock(nextBreak.id);
  }

  async function resetPomodoroTimer(): Promise<void> {
    if (!timer || !timer.activeBlockId) return;
    const next: TimerSession = { ...timer, state: "paused", startedAt: null, elapsedSeconds: 0 };
    setTimer(next);
    await persistTimer(next);
  }

  return {
    timer,
    timerUi,
    startTimer,
    togglePause,
    resetPomodoroTimer,
    goToNextBreak,
    skipToNextFocus,
    playBlock,
    persistTimer,
  };
}

