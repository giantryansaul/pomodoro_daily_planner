import { useMemo } from "react";
import { dayStore } from "../dayStore";
import { PLANNER_DATE_ISO } from "../planner/constants";
import { useTimerTick } from "./useTimerTick";
import {
  durationInSeconds,
  isNonPomodoroTimelineBlock,
  pomodoroSessionContext,
} from "../planner/blocks";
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
};

export function useTimerControls({ orderedTimeline, timer, setTimer }: UseTimerControlsArgs): UseTimerControlsResult {
  useTimerTick(setTimer);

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
    const displayedElapsedSeconds = activeBlock ? (timer?.elapsedSeconds ?? 0) : 0;
    const remainingSeconds = Math.max(displayedBlockDurationSeconds - displayedElapsedSeconds, 0);
    const progressPercent =
      displayedBlockDurationSeconds > 0 ? Math.min((displayedElapsedSeconds / displayedBlockDurationSeconds) * 100, 100) : 0;
    const almostDone = displayedBlockDurationSeconds > 0 && remainingSeconds <= displayedBlockDurationSeconds * 0.2;

    return { variant, label, remainingSeconds, progressPercent, almostDone };
  }, [activeBlock, displayedBlock, orderedTimeline, timer?.elapsedSeconds]);

  async function persistTimer(next: TimerSession): Promise<void> {
    await dayStore.upsertTimerSession(PLANNER_DATE_ISO, next);
  }

  async function playBlock(blockId: string): Promise<void> {
    if (!timer) return;
    const next = { ...timer, activeBlockId: blockId, state: "running" as const, elapsedSeconds: 0 };
    setTimer(next);
    await persistTimer(next);
  }

  async function startTimer(): Promise<void> {
    if (!timer) return;
    if (timer.state === "paused" && timer.activeBlockId) {
      const next = { ...timer, state: "running" as const };
      setTimer(next);
      await persistTimer(next);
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
    const next = {
      ...timer,
      activeBlockId: targetBlock.id,
      state: "running" as const,
      elapsedSeconds: keepElapsed ? timer.elapsedSeconds : 0,
    };
    setTimer(next);
    await persistTimer(next);
  }

  async function togglePause(): Promise<void> {
    if (!timer || timer.state !== "running") return;
    const next: TimerSession = { ...timer, state: "paused" };
    setTimer(next);
    await persistTimer(next);
  }

  async function skipToNextFocus(): Promise<void> {
    if (!timer || !timer.activeBlockId) return;
    const currentIndex = orderedTimeline.findIndex((block) => block.id === timer.activeBlockId);
    const nextFocus = orderedTimeline
      .slice(currentIndex + 1)
      .find((block) => block.blockType === "focus" && block.status !== "completed");
    const next = {
      ...timer,
      activeBlockId: nextFocus?.id ?? null,
      elapsedSeconds: 0,
      state: nextFocus ? ("running" as const) : ("completed" as const),
    };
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
    const next: TimerSession = { ...timer, elapsedSeconds: 0, state: "paused" };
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

