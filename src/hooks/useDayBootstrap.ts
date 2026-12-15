import type { Dispatch, SetStateAction } from "react";
import { useCallback, useState } from "react";
import { dayStore } from "../dayStore";
import { DEFAULT_DAY_END_TIME, DEFAULT_DAY_START_TIME, PLANNER_DATE_ISO } from "../planner/constants";
import { mapStoreEventsToClientRows, mapStoreTasksToClientRows } from "../planner/bootstrapMappers";
import { normalizeRecurring } from "../planner/recurring";
import { sortByStartTime } from "../planner/blocks";
import { runSession } from "../planner/timerSession";
import type { EventInput, RecurringItemTimed, TaskInput } from "../planner/types";
import type { ScheduleBlock as Block, TimerSession } from "../types";

export type UseDayBootstrapArgs = {
  setTasks: Dispatch<SetStateAction<TaskInput[]>>;
  setRecurring: Dispatch<SetStateAction<RecurringItemTimed[]>>;
  setEvents: Dispatch<SetStateAction<EventInput[]>>;
  setTimeline: Dispatch<SetStateAction<Block[]>>;
  setTimer: Dispatch<SetStateAction<TimerSession | null>>;
  setUnscheduledCount: Dispatch<SetStateAction<number>>;
  setDayStartTime: Dispatch<SetStateAction<string>>;
  setDayEndTime: Dispatch<SetStateAction<string>>;
};

/**
 * Initial load: reads tasks, recurring, events, timeline, timer, day boundaries;
 * generates a plan when the timeline is empty.
 */
export function useDayBootstrap({
  setTasks,
  setRecurring,
  setEvents,
  setTimeline,
  setTimer,
  setUnscheduledCount,
  setDayStartTime,
  setDayEndTime,
}: UseDayBootstrapArgs): { loadDay: () => Promise<void>; loading: boolean } {
  const [loading, setLoading] = useState(true);

  const loadDay = useCallback(async (): Promise<void> => {
    const dateIso = PLANNER_DATE_ISO;
    const defaultsData = await dayStore.getDayBoundaryDefaults();
    const dayStart = defaultsData.dayStartTimeHhmm ?? DEFAULT_DAY_START_TIME;
    const dayEnd = defaultsData.dayEndTimeHhmm ?? DEFAULT_DAY_END_TIME;
    setDayStartTime(dayStart);
    setDayEndTime(dayEnd);

    // Events an earlier import parked for this day land before the day is read.
    await dayStore.applyPendingImport(dateIso, { dayStartTimeHhmm: dayStart, dayEndTimeHhmm: dayEnd });

    const [tasksData, recurringData, eventsData, timelineData, timerData] = await Promise.all([
      dayStore.getTasks(dateIso),
      dayStore.getRecurring(dateIso),
      dayStore.getEvents(dateIso),
      dayStore.getTimeline(dateIso),
      dayStore.getTimerSession(dateIso),
    ]);

    setTasks(mapStoreTasksToClientRows(tasksData.tasks));
    setRecurring(normalizeRecurring(recurringData.recurring));
    setEvents(mapStoreEventsToClientRows(eventsData.events));

    let nextTimeline = sortByStartTime(timelineData.blocks);
    let nextTimerSession = timerData.session;
    if (nextTimeline.length === 0) {
      const planData = await dayStore.generatePlan(dateIso, { dayStartTimeHhmm: dayStart, dayEndTimeHhmm: dayEnd });
      setUnscheduledCount(planData.unscheduledTasks.length);
      const [timelineReload, tasksReload, recurringReload, eventsReload, timerReload] = await Promise.all([
        dayStore.getTimeline(dateIso),
        dayStore.getTasks(dateIso),
        dayStore.getRecurring(dateIso),
        dayStore.getEvents(dateIso),
        dayStore.getTimerSession(dateIso),
      ]);
      nextTimeline = sortByStartTime(timelineReload.blocks);
      setTasks(mapStoreTasksToClientRows(tasksReload.tasks));
      setRecurring(normalizeRecurring(recurringReload.recurring));
      setEvents(mapStoreEventsToClientRows(eventsReload.events));
      nextTimerSession = timerReload.session;
    }

    // Sessions saved before start times were recorded: count on from now, or they would never move.
    const { state, startedAt, activeBlockId, elapsedSeconds } = nextTimerSession;
    if (state === "running" && !startedAt && activeBlockId) {
      nextTimerSession = runSession(nextTimerSession, activeBlockId, Date.now(), elapsedSeconds);
      await dayStore.upsertTimerSession(dateIso, nextTimerSession);
    }

    setTimeline(nextTimeline);
    setTimer(nextTimerSession);
    setLoading(false);
  }, [
    setTasks,
    setRecurring,
    setEvents,
    setTimeline,
    setTimer,
    setUnscheduledCount,
    setDayStartTime,
    setDayEndTime,
  ]);

  return { loadDay, loading };
}
