import { useCallback, useMemo, useState } from "react";
import { dayStore } from "../dayStore";
import {
  blockEndMs,
  blockStartMs,
  blocksAreAdjacent,
  isNonPomodoroTimelineBlock,
  sortByStartTime,
} from "../planner/blocks";
import {
  DEFAULT_RECURRING_START_TIME,
  MAX_POMODORO,
  MIN_POMODORO,
  PLANNER_DATE_ISO,
} from "../planner/constants";
import { runSession } from "../planner/timerSession";
import { clampRecurringPomosForUi, normalizeRecurring, recurringTaskEndFromStart } from "../planner/recurring";
import type { CalendarItem, RecurringItemTimed, TimelineEditDraft } from "../planner/types";
import { addMinutesIso, clampEventEndTime, isoAtPlannerDayTime, minutesFromDayStart, timeInputFromIso } from "../planner/time";
import type { DayCalendarActions, DayCalendarEdit } from "../planner/DayCalendar";
import type { TimerColumnTaskActions } from "../planner/TimerColumn";
import type { ScheduleBlock as Block, TimerSession } from "../types";
import { snapMinutesToNearestSlot } from "../planner/calendar";

export type UseTimelineActionsArgs = {
  orderedTimeline: Block[];
  recurring: RecurringItemTimed[];
  setRecurring: React.Dispatch<React.SetStateAction<RecurringItemTimed[]>>;
  setTimeline: React.Dispatch<React.SetStateAction<Block[]>>;
  setUnscheduledCount: React.Dispatch<React.SetStateAction<number>>;
  dayStartTime: string;
  dayEndTime: string;
  timer: TimerSession | null;
  setTimer: React.Dispatch<React.SetStateAction<TimerSession | null>>;
  playBlock: (blockId: string) => Promise<void>;
  refreshTasksFromStore: () => Promise<void>;
  refreshEventsFromStore: () => Promise<void>;
  refreshTimelineAndRelated: (setTimer: React.Dispatch<React.SetStateAction<TimerSession | null>>) => Promise<void>;
};

export type UseTimelineActionsResult = {
  dayCalendarEdit: DayCalendarEdit;
  dayCalendarActions: DayCalendarActions;
  timerColumnTaskActions: TimerColumnTaskActions;
  clearTimelineEdit: () => void;
  submitCalendarSlotEvent: (draft: { title: string; startHhmm: string; endHhmm: string } | null) => Promise<void>;
  submitCalendarSlotTask: (draft: { title: string; startHhmm: string; estimatedPomodoros: number } | null) => Promise<void>;
};

export function useTimelineActions({
  orderedTimeline,
  recurring,
  setRecurring,
  setTimeline,
  setUnscheduledCount,
  dayStartTime,
  dayEndTime,
  timer,
  setTimer,
  playBlock,
  refreshTasksFromStore,
  refreshEventsFromStore,
  refreshTimelineAndRelated,
}: UseTimelineActionsArgs): UseTimelineActionsResult {
  const [editingTimelineBlockId, setEditingTimelineBlockId] = useState<string | null>(null);
  const [timelineEditDraft, setTimelineEditDraft] = useState<TimelineEditDraft>({ label: "", startTime: "", endTime: "" });

  const clearTimelineEdit = useCallback(() => {
    setEditingTimelineBlockId(null);
    setTimelineEditDraft({ label: "", startTime: "", endTime: "" });
  }, []);

  const completeBlock = useCallback(async (blockId: string): Promise<void> => {
    const targetBlock = orderedTimeline.find((block) => block.id === blockId);
    if (!targetBlock || targetBlock.status === "completed") return;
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

  const revertBlockFromCalendar = useCallback(async (blockId: string): Promise<void> => {
    const { ok } = await dayStore.revertBlockCompletion(PLANNER_DATE_ISO, blockId);
    if (!ok) return;
    await Promise.all([refreshTasksFromStore(), refreshTimelineAndRelated(setTimer)]);
  }, [refreshTasksFromStore, refreshTimelineAndRelated, setTimer]);

  const beginTimelineEdit = useCallback((block: Block): void => {
    setEditingTimelineBlockId(block.id);
    setTimelineEditDraft({
      label: block.label,
      startTime: timeInputFromIso(block.startTimeIso),
      endTime: timeInputFromIso(block.endTimeIso),
    });
  }, []);

  const saveTimelineEdit = useCallback(async (block: Block): Promise<void> => {
    const nextLabel = timelineEditDraft.label.trim();
    if (!nextLabel) return;
    if (block.blockType === "focus" && (block.sourceTaskId || block.sourceDailyRecurringId)) {
      const startTimeIso = isoAtPlannerDayTime(timelineEditDraft.startTime);
      const focusEndTimeIso = addMinutesIso(startTimeIso, 25);
      const breakEndTimeIso = addMinutesIso(startTimeIso, 30);
      await dayStore.updateFocusSession(PLANNER_DATE_ISO, block.id, {
        label: nextLabel,
        startTimeIso,
        focusEndTimeIso,
        breakEndTimeIso,
      });
      setTimeline((current) =>
        sortByStartTime(
          current.map((entry) => {
            if (entry.id === block.id) {
              return { ...entry, label: nextLabel, startTimeIso, endTimeIso: focusEndTimeIso };
            }
            if (entry.blockType === "break" && blocksAreAdjacent(block, entry)) {
              return { ...entry, startTimeIso: focusEndTimeIso, endTimeIso: breakEndTimeIso };
            }
            if (block.sourceTaskId && entry.sourceTaskId === block.sourceTaskId) {
              return { ...entry, label: nextLabel };
            }
            if (
              block.sourceDailyRecurringId
              && entry.sourceDailyRecurringId === block.sourceDailyRecurringId
              && entry.blockType === "focus"
            ) {
              return { ...entry, label: nextLabel };
            }
            return entry;
          }),
        ),
      );
    } else if (block.blockType === "fixed_event" || block.blockType === "recurring_event") {
      const startTimeIso = isoAtPlannerDayTime(timelineEditDraft.startTime);
      const endTimeIso = isoAtPlannerDayTime(timelineEditDraft.endTime);
      if (new Date(startTimeIso).getTime() >= new Date(endTimeIso).getTime()) return;
      await dayStore.updateTimelineEvent(PLANNER_DATE_ISO, block.id, { label: nextLabel, startTimeIso, endTimeIso });
      setTimeline((current) =>
        sortByStartTime(
          current.map((entry) => (entry.id === block.id ? { ...entry, label: nextLabel, startTimeIso, endTimeIso } : entry)),
        ),
      );
    }
    clearTimelineEdit();
  }, [clearTimelineEdit, setTimeline, timelineEditDraft.endTime, timelineEditDraft.label, timelineEditDraft.startTime]);

  const commitCalendarMove = useCallback(async (item: CalendarItem, deltaMinutes: number): Promise<void> => {
    if (deltaMinutes === 0) return;
    const block = item.block;
    const startMin = minutesFromDayStart(block.startTimeIso) + deltaMinutes;
    const startHhmm = snapMinutesToNearestSlot(startMin);
    const startTimeIso = isoAtPlannerDayTime(startHhmm);

    if (item.kind === "focus-session") {
      const actualBreakEnd = item.breakBlock ? addMinutesIso(addMinutesIso(startTimeIso, 25), 5) : addMinutesIso(startTimeIso, 25);
      await dayStore.updateFocusSession(PLANNER_DATE_ISO, block.id, {
        label: block.label.trim(),
        startTimeIso,
        focusEndTimeIso: addMinutesIso(startTimeIso, 25),
        breakEndTimeIso: actualBreakEnd,
      });
    } else if (block.blockType === "fixed_event" || block.blockType === "recurring_event") {
      const durMs = blockEndMs(block) - blockStartMs(block);
      const endTimeIso = new Date(new Date(startTimeIso).getTime() + durMs).toISOString();
      await dayStore.updateTimelineEvent(PLANNER_DATE_ISO, block.id, {
        label: block.label.trim(),
        startTimeIso,
        endTimeIso,
      });
    }
    await Promise.all([refreshTasksFromStore(), refreshTimelineAndRelated(setTimer)]);
    if (block.blockType === "fixed_event" || block.blockType === "recurring_event") {
      await refreshEventsFromStore();
    }
  }, [refreshEventsFromStore, refreshTasksFromStore, refreshTimelineAndRelated, setTimer]);

  const handleCommitEventResize = useCallback(async (block: Block, finalEndIso: string): Promise<void> => {
    await dayStore.updateTimelineEvent(PLANNER_DATE_ISO, block.id, {
      label: block.label.trim(),
      startTimeIso: block.startTimeIso,
      endTimeIso: finalEndIso,
    });
    await Promise.all([refreshEventsFromStore(), refreshTimelineAndRelated(setTimer)]);
  }, [refreshEventsFromStore, refreshTimelineAndRelated, setTimer]);

  const promoteAdhocTaskToRecurring = useCallback(async (serverId: string): Promise<void> => {
    const res = await dayStore.promoteTaskToRecurringTemplate(PLANNER_DATE_ISO, serverId, {
      dayStartTimeHhmm: dayStartTime,
      dayEndTimeHhmm: dayEndTime,
    });
    if (!res.ok || !res.result) return;
    setUnscheduledCount(res.result.unscheduledTasks.length);
    await Promise.all([refreshTasksFromStore(), refreshTimelineAndRelated(setTimer)]);
  }, [dayEndTime, dayStartTime, refreshTasksFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const removeAdhocTask = useCallback(async (serverId: string): Promise<void> => {
    const res = await dayStore.removeTaskById(PLANNER_DATE_ISO, serverId, {
      dayStartTimeHhmm: dayStartTime,
      dayEndTimeHhmm: dayEndTime,
    });
    if (!res.ok || !res.result) return;
    setUnscheduledCount(res.result.unscheduledTasks.length);
    await Promise.all([refreshTasksFromStore(), refreshTimelineAndRelated(setTimer)]);
  }, [dayEndTime, dayStartTime, refreshTasksFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const promoteFixedEventToRecurring = useCallback(async (eventId: string): Promise<void> => {
    const res = await dayStore.promoteFixedEventToRecurringTemplate(PLANNER_DATE_ISO, eventId, {
      dayStartTimeHhmm: dayStartTime,
      dayEndTimeHhmm: dayEndTime,
    });
    if (!res.ok || !res.result) return;
    setUnscheduledCount(res.result.unscheduledTasks.length);
    await Promise.all([refreshEventsFromStore(), refreshTimelineAndRelated(setTimer), refreshTasksFromStore()]);
  }, [dayEndTime, dayStartTime, refreshEventsFromStore, refreshTasksFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const demoteRecurringTaskRow = useCallback(async (dailyRecurringId: string): Promise<void> => {
    const res = await dayStore.demoteRecurringTaskToOneOff(PLANNER_DATE_ISO, dailyRecurringId, {
      dayStartTimeHhmm: dayStartTime,
      dayEndTimeHhmm: dayEndTime,
    });
    if (!res.ok || !res.result) return;
    setUnscheduledCount(res.result.unscheduledTasks.length);
    await Promise.all([refreshTasksFromStore(), refreshTimelineAndRelated(setTimer)]);
  }, [dayEndTime, dayStartTime, refreshTasksFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const demoteRecurringCalendarRow = useCallback(async (dailyRecurringId: string): Promise<void> => {
    const res = await dayStore.demoteRecurringCalendarToOneOff(PLANNER_DATE_ISO, dailyRecurringId, {
      dayStartTimeHhmm: dayStartTime,
      dayEndTimeHhmm: dayEndTime,
    });
    if (!res.ok || !res.result) return;
    setUnscheduledCount(res.result.unscheduledTasks.length);
    await Promise.all([refreshEventsFromStore(), refreshTimelineAndRelated(setTimer)]);
  }, [dayEndTime, dayStartTime, refreshEventsFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const removeFixedEventRow = useCallback(async (serverId: string): Promise<void> => {
    const res = await dayStore.removeFixedEventById(PLANNER_DATE_ISO, serverId, {
      dayStartTimeHhmm: dayStartTime,
      dayEndTimeHhmm: dayEndTime,
    });
    if (!res.ok || !res.result) return;
    setUnscheduledCount(res.result.unscheduledTasks.length);
    await Promise.all([refreshEventsFromStore(), refreshTimelineAndRelated(setTimer)]);
  }, [dayEndTime, dayStartTime, refreshEventsFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const deleteRecurringTemplateForItem = useCallback(async (templateId: string, title: string): Promise<void> => {
    const confirmed = window.confirm(
      `Delete recurring template "${title}"? It is removed for future days and the timeline is regenerated when one exists.`,
    );
    if (!confirmed) return;
    await dayStore.deleteRecurringTemplate(PLANNER_DATE_ISO, templateId);
    await Promise.all([refreshTimelineAndRelated(setTimer), refreshTasksFromStore(), refreshEventsFromStore()]);
  }, [refreshEventsFromStore, refreshTasksFromStore, refreshTimelineAndRelated, setTimer]);

  const removeCalendarBlock = useCallback(async (block: Block): Promise<void> => {
    if (block.sourceTaskId) {
      const res = await dayStore.removeTaskById(PLANNER_DATE_ISO, block.sourceTaskId, {
        dayStartTimeHhmm: dayStartTime,
        dayEndTimeHhmm: dayEndTime,
      });
      if (!res.ok || !res.result) return;
      setUnscheduledCount(res.result.unscheduledTasks.length);
      await Promise.all([refreshTasksFromStore(), refreshTimelineAndRelated(setTimer)]);
      return;
    }
    if (block.sourceEventId) {
      const res = await dayStore.removeFixedEventById(PLANNER_DATE_ISO, block.sourceEventId, {
        dayStartTimeHhmm: dayStartTime,
        dayEndTimeHhmm: dayEndTime,
      });
      if (!res.ok || !res.result) return;
      setUnscheduledCount(res.result.unscheduledTasks.length);
      await Promise.all([refreshEventsFromStore(), refreshTimelineAndRelated(setTimer), refreshTasksFromStore()]);
      return;
    }
    if (block.sourceDailyRecurringId) {
      const row = recurring.find((r) => r.id === block.sourceDailyRecurringId);
      if (!row) return;
      await deleteRecurringTemplateForItem(row.recurringTemplateId, row.titleSnapshot);
    }
  }, [dayEndTime, dayStartTime, deleteRecurringTemplateForItem, recurring, refreshEventsFromStore, refreshTasksFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const handleCalendarRepeatClick = useCallback(async (block: Block): Promise<void> => {
    if (block.blockType === "fixed_event" && block.sourceEventId) {
      await promoteFixedEventToRecurring(block.sourceEventId);
      return;
    }
    if (block.blockType === "focus" && block.sourceTaskId && !block.sourceDailyRecurringId) {
      await promoteAdhocTaskToRecurring(block.sourceTaskId);
      return;
    }
    if (block.sourceDailyRecurringId || block.blockType === "recurring_event") {
      const row = recurring.find((r) => r.id === block.sourceDailyRecurringId);
      if (!row) return;
      if (row.kind === "calendar_event") {
        await demoteRecurringCalendarRow(row.id);
      } else {
        await demoteRecurringTaskRow(row.id);
      }
    }
  }, [demoteRecurringCalendarRow, demoteRecurringTaskRow, promoteAdhocTaskToRecurring, promoteFixedEventToRecurring, recurring]);

  const setTimelineTaskCompletion = useCallback(async (serverId: string, completed: boolean): Promise<void> => {
    const { ok } = await dayStore.setTaskCompletion(PLANNER_DATE_ISO, serverId, completed);
    if (!ok) return;
    const [, timelineData, timerData] = await Promise.all([
      refreshTasksFromStore(),
      dayStore.getTimeline(PLANNER_DATE_ISO),
      dayStore.getTimerSession(PLANNER_DATE_ISO),
    ]);
    setTimeline(sortByStartTime(timelineData.blocks));
    setTimer(timerData.session);
  }, [refreshTasksFromStore, setTimeline, setTimer]);

  const adjustTimelineTaskPomodoros = useCallback(async (serverId: string, delta: number): Promise<void> => {
    const { ok } = await dayStore.adjustTaskEstimatedPomodoros(PLANNER_DATE_ISO, serverId, delta, {
      dayStartTimeHhmm: dayStartTime,
      dayEndTimeHhmm: dayEndTime,
    });
    if (!ok) return;
    const [, timelineData, timerData] = await Promise.all([
      refreshTasksFromStore(),
      dayStore.getTimeline(PLANNER_DATE_ISO),
      dayStore.getTimerSession(PLANNER_DATE_ISO),
    ]);
    setTimeline(sortByStartTime(timelineData.blocks));
    setTimer(timerData.session);
  }, [dayEndTime, dayStartTime, refreshTasksFromStore, setTimeline, setTimer]);

  const commitRecurringPomodorosCount = useCallback(async (item: RecurringItemTimed, count: number, regenerateTimeline: boolean): Promise<void> => {
    const pomos = Math.min(MAX_POMODORO, Math.max(MIN_POMODORO, count));
    const startH = item.startTimeSnapshotHhmm ?? DEFAULT_RECURRING_START_TIME;
    const merged: RecurringItemTimed = {
      ...item,
      estimatedPomodoros: pomos,
      endTimeSnapshotHhmm: recurringTaskEndFromStart(startH, pomos),
    };
    setRecurring((current) => current.map((entry) => (entry.id === item.id ? merged : entry)));
    await dayStore.updateRecurring(PLANNER_DATE_ISO, [
      {
        id: merged.id,
        isCompleted: merged.isCompleted,
        titleSnapshot: merged.titleSnapshot,
        startTimeHhmm: merged.startTimeSnapshotHhmm ?? undefined,
        estimatedPomodoros: pomos,
      },
    ]);
    if (regenerateTimeline) {
      const planData = await dayStore.generatePlan(PLANNER_DATE_ISO, { dayStartTimeHhmm: dayStartTime, dayEndTimeHhmm: dayEndTime });
      setUnscheduledCount(planData.unscheduledTasks.length);
      await Promise.all([refreshTimelineAndRelated(setTimer), refreshTasksFromStore()]);
    }
  }, [dayEndTime, dayStartTime, refreshTasksFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const adjustRecurringPomodorosByDelta = useCallback(async (item: RecurringItemTimed, delta: number, regenerateTimeline: boolean): Promise<void> => {
    const current = clampRecurringPomosForUi(item.estimatedPomodoros);
    const next = Math.min(MAX_POMODORO, Math.max(MIN_POMODORO, current + delta));
    if (next === current) return;
    await commitRecurringPomodorosCount(item, next, regenerateTimeline);
  }, [commitRecurringPomodorosCount]);

  const setTimelineRecurringCompletion = useCallback(async (dailyRecurringRowId: string, completed: boolean): Promise<void> => {
    const { ok } = await dayStore.setRecurringCompletion(PLANNER_DATE_ISO, dailyRecurringRowId, completed);
    if (!ok) return;
    await refreshTimelineAndRelated(setTimer);
  }, [refreshTimelineAndRelated, setTimer]);

  const submitCalendarSlotEvent = useCallback(async (draft: { title: string; startHhmm: string; endHhmm: string } | null): Promise<void> => {
    if (!draft?.title.trim()) return;
    const { title, startHhmm, endHhmm } = draft;
    const safeEnd = clampEventEndTime(startHhmm, endHhmm);
    const result = await dayStore.appendFixedEventAndGeneratePlan(
      PLANNER_DATE_ISO,
      {
        title: title.trim(),
        startTimeIso: `${PLANNER_DATE_ISO}T${startHhmm}:00`,
        endTimeIso: `${PLANNER_DATE_ISO}T${safeEnd}:00`,
      },
      { dayStartTimeHhmm: dayStartTime, dayEndTimeHhmm: dayEndTime },
    );
    if (result.ok && result.result) {
      setUnscheduledCount(result.result.unscheduledTasks.length);
    }
    await Promise.all([refreshEventsFromStore(), refreshTimelineAndRelated(setTimer)]);
  }, [dayEndTime, dayStartTime, refreshEventsFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const submitCalendarSlotTask = useCallback(async (draft: { title: string; startHhmm: string; estimatedPomodoros: number } | null): Promise<void> => {
    if (!draft?.title.trim()) return;
    const { title, startHhmm, estimatedPomodoros } = draft;
    const res = await dayStore.appendTaskWithPreferredStart(
      PLANNER_DATE_ISO,
      { title: title.trim(), estimatedPomodoros },
      startHhmm,
      { dayStartTimeHhmm: dayStartTime, dayEndTimeHhmm: dayEndTime },
    );
    if (res.ok && res.result) {
      setUnscheduledCount(res.result.unscheduledTasks.length);
    }
    await Promise.all([refreshTasksFromStore(), refreshTimelineAndRelated(setTimer)]);
  }, [dayEndTime, dayStartTime, refreshTasksFromStore, refreshTimelineAndRelated, setTimer, setUnscheduledCount]);

  const dayCalendarEdit: DayCalendarEdit = useMemo(() => ({
    editingTimelineBlockId,
    timelineEditDraft,
    setTimelineEditDraft,
    onBeginTimelineEdit: beginTimelineEdit,
    onSaveTimelineEdit: saveTimelineEdit,
    onCancelTimelineEdit: clearTimelineEdit,
  }), [beginTimelineEdit, clearTimelineEdit, editingTimelineBlockId, saveTimelineEdit, timelineEditDraft]);

  const dayCalendarActions: DayCalendarActions = useMemo(() => ({
    onPlayBlock: playBlock,
    onCompleteBlock: completeBlock,
    onRevertBlock: revertBlockFromCalendar,
    onCalendarRepeatClick: handleCalendarRepeatClick,
    onRemoveCalendarBlock: removeCalendarBlock,
    onCommitCalendarMove: commitCalendarMove,
    onCommitEventResize: handleCommitEventResize,
    onOpenSlotAddEvent: () => {},
    onOpenSlotAddTask: () => {},
  }), [commitCalendarMove, completeBlock, handleCalendarRepeatClick, handleCommitEventResize, playBlock, removeCalendarBlock, revertBlockFromCalendar]);

  const timerColumnTaskActions: TimerColumnTaskActions = useMemo(() => ({
    onAdjustTimelineTaskPomodoros: (serverId, delta) => { void adjustTimelineTaskPomodoros(serverId, delta); },
    onPromoteAdhocTaskToRecurring: (serverId) => { void promoteAdhocTaskToRecurring(serverId); },
    onRemoveAdhocTask: (serverId) => { void removeAdhocTask(serverId); },
    onSetTimelineTaskCompletion: (serverId, completed) => { void setTimelineTaskCompletion(serverId, completed); },
    onAdjustRecurringPomodorosByDelta: (item, delta, regenerateTimeline) => { void adjustRecurringPomodorosByDelta(item, delta, regenerateTimeline); },
    onDemoteRecurringTaskRow: (id) => { void demoteRecurringTaskRow(id); },
    onDeleteRecurringTemplateForItem: (templateId, title) => { void deleteRecurringTemplateForItem(templateId, title); },
    onSetTimelineRecurringCompletion: (dailyRecurringRowId, completed) => { void setTimelineRecurringCompletion(dailyRecurringRowId, completed); },
    onPromoteFixedEventToRecurring: (eventId) => { void promoteFixedEventToRecurring(eventId); },
    onRemoveFixedEventRow: (serverId) => { void removeFixedEventRow(serverId); },
    onDemoteRecurringCalendarRow: (id) => { void demoteRecurringCalendarRow(id); },
  }), [
    adjustRecurringPomodorosByDelta,
    adjustTimelineTaskPomodoros,
    deleteRecurringTemplateForItem,
    demoteRecurringCalendarRow,
    demoteRecurringTaskRow,
    promoteAdhocTaskToRecurring,
    promoteFixedEventToRecurring,
    removeAdhocTask,
    removeFixedEventRow,
    setTimelineRecurringCompletion,
    setTimelineTaskCompletion,
  ]);

  return {
    dayCalendarEdit,
    dayCalendarActions,
    timerColumnTaskActions,
    clearTimelineEdit,
    submitCalendarSlotEvent,
    submitCalendarSlotTask,
  };
}

