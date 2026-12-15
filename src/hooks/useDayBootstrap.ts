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
  setDayStartTime: Dispatch<SetStateAction<string>>;
  setDayEndTime: Dispatch<SetStateAction<string>>;
};

/**
 * Initial load: applies any parked import, syncs the timeline (events and recurring items onto the
 * calendar; task pomodoros stay where they are), then reads tasks, recurring, events, timeline, timer
 * and day boundaries.
 */
export function useDayBootstrap({
  setTasks,
  setRecurring,
  setEvents,
  setTimeline,
  setTimer,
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
    await dayStore.applyPendingImport(dateIso);
    await dayStore.syncDay(dateIso);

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

    // Sessions saved before start times were recorded: count on from now, or they would never move.
    let timerSession = timerData.session;
    const { state, startedAt, activeBlockId, elapsedSeconds } = timerSession;
    if (state === "running" && !startedAt && activeBlockId) {
      timerSession = runSession(timerSession, activeBlockId, Date.now(), elapsedSeconds);
      await dayStore.upsertTimerSession(dateIso, timerSession);
    }

    setTimeline(sortByStartTime(timelineData.blocks));
    setTimer(timerSession);
    setLoading(false);
  }, [
    setTasks,
    setRecurring,
    setEvents,
    setTimeline,
    setTimer,
    setDayStartTime,
    setDayEndTime,
  ]);

  return { loadDay, loading };
}
