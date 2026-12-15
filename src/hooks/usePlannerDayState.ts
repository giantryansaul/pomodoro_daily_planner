import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { dayStore } from "../dayStore";
import { useDayBootstrap } from "./useDayBootstrap";
import {
  DEFAULT_DAY_END_TIME,
  DEFAULT_DAY_START_TIME,
  PLANNER_DATE_ISO,
  TIME_OPTIONS,
} from "../planner/constants";
import { newClientId } from "../planner/ids";
import { normalizeRecurring } from "../planner/recurring";
import { sortByStartTime } from "../planner/blocks";
import { mapStoreEventToClientRow, mapStoreEventsToClientRows, mapStoreTasksToClientRows } from "../planner/bootstrapMappers";
import type { EventInput, RecurringItemTimed, TaskInput } from "../planner/types";
import { formatDateParts, parseHhmmToMinutes } from "../planner/time";
import type { DayBoundaryDefaults, ScheduleBlock as Block, TimerSession } from "../types";

export type UsePlannerDayState = {
  loading: boolean;
  tasks: TaskInput[];
  recurring: RecurringItemTimed[];
  recurringTaskRows: RecurringItemTimed[];
  recurringCalendarRows: RecurringItemTimed[];
  events: EventInput[];
  timeline: Block[];
  dayStartTime: string;
  dayEndTime: string;
  dayEndOptions: string[];
  dateParts: { weekday: string; dateText: string };

  setTasks: Dispatch<SetStateAction<TaskInput[]>>;
  setRecurring: Dispatch<SetStateAction<RecurringItemTimed[]>>;
  setEvents: Dispatch<SetStateAction<EventInput[]>>;
  setTimeline: Dispatch<SetStateAction<Block[]>>;
  setDayStartTime: Dispatch<SetStateAction<string>>;
  setDayEndTime: Dispatch<SetStateAction<string>>;

  refreshTasksFromStore: () => Promise<void>;
  refreshEventsFromStore: () => Promise<void>;
  refreshTimelineAndRelated: (setTimer: Dispatch<SetStateAction<TimerSession | null>>) => Promise<void>;

  handleDayStartTimeChange: (nextStartTime: string) => void;
  handleDayEndTimeChange: (nextEndTime: string) => void;
  resetDay: (setTimer: Dispatch<SetStateAction<TimerSession | null>>, clearTimelineEdit: () => void) => Promise<void>;
  clearDay: (setTimer: Dispatch<SetStateAction<TimerSession | null>>, clearTimelineEdit: () => void) => Promise<void>;
};

export function usePlannerDayState(
  setTimer: Dispatch<SetStateAction<TimerSession | null>>,
): UsePlannerDayState {
  const [tasks, setTasks] = useState<TaskInput[]>([]);
  const [recurring, setRecurring] = useState<RecurringItemTimed[]>([]);
  const [events, setEvents] = useState<EventInput[]>([]);
  const [timeline, setTimeline] = useState<Block[]>([]);
  const [dayStartTime, setDayStartTime] = useState(DEFAULT_DAY_START_TIME);
  const [dayEndTime, setDayEndTime] = useState(DEFAULT_DAY_END_TIME);

  const { loadDay, loading } = useDayBootstrap({
    setTasks,
    setRecurring,
    setEvents,
    setTimeline,
    setTimer,
    setDayStartTime,
    setDayEndTime,
  });

  useEffect(() => {
    void loadDay();
  }, [loadDay]);

  const recurringTaskRows = useMemo(() => {
    return [...recurring]
      .filter((item) => item.kind !== "calendar_event")
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [recurring]);

  const recurringCalendarRows = useMemo(() => {
    return [...recurring]
      .filter((item) => item.kind === "calendar_event")
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [recurring]);

  const dateParts = formatDateParts(PLANNER_DATE_ISO);

  const dayEndOptions = useMemo(
    () => TIME_OPTIONS.filter((time) => parseHhmmToMinutes(time) > parseHhmmToMinutes(dayStartTime)),
    [dayStartTime],
  );

  useEffect(() => {
    if (parseHhmmToMinutes(dayEndTime) > parseHhmmToMinutes(dayStartTime)) return;
    if (dayEndOptions.length > 0) {
      setDayEndTime(dayEndOptions[0]);
    }
  }, [dayEndOptions, dayEndTime, dayStartTime]);

  const refreshTasksFromStore = useCallback(async (): Promise<void> => {
    const tasksData = await dayStore.getTasks(PLANNER_DATE_ISO);
    setTasks((prev) => {
      const clientIdByServerId = new Map(
        prev.filter((task) => task.serverId).map((task) => [task.serverId as string, task.clientId]),
      );
      return tasksData.tasks.map((task) => ({
        clientId: clientIdByServerId.get(task.id) ?? newClientId(),
        serverId: task.id,
        title: task.title,
        estimatedPomodoros: task.estimatedPomodoros ?? undefined,
        status: task.status,
      }));
    });
  }, []);

  const refreshEventsFromStore = useCallback(async (): Promise<void> => {
    const ev = await dayStore.getEvents(PLANNER_DATE_ISO);
    setEvents((prev) => {
      const clientIdByServerId = new Map(
        prev.filter((e) => e.serverId).map((e) => [e.serverId as string, e.clientId]),
      );
      return ev.events.map((event) => mapStoreEventToClientRow(event, clientIdByServerId.get(event.id)));
    });
  }, []);

  async function persistDayBoundaryDefaults(next: DayBoundaryDefaults): Promise<void> {
    await dayStore.setDayBoundaryDefaults(next);
  }

  const handleDayStartTimeChange = useCallback((nextStartTime: string): void => {
    const nextEndTime = parseHhmmToMinutes(dayEndTime) > parseHhmmToMinutes(nextStartTime)
      ? dayEndTime
      : TIME_OPTIONS.find((time) => parseHhmmToMinutes(time) > parseHhmmToMinutes(nextStartTime)) ?? DEFAULT_DAY_END_TIME;
    setDayStartTime(nextStartTime);
    setDayEndTime(nextEndTime);
    void persistDayBoundaryDefaults({ dayStartTimeHhmm: nextStartTime, dayEndTimeHhmm: nextEndTime });
  }, [dayEndTime]);

  const handleDayEndTimeChange = useCallback((nextEndTime: string): void => {
    setDayEndTime(nextEndTime);
    void persistDayBoundaryDefaults({ dayStartTimeHhmm: dayStartTime, dayEndTimeHhmm: nextEndTime });
  }, [dayStartTime]);

  const refreshTimelineAndRelated = useCallback(async (setTimerInner: Dispatch<SetStateAction<TimerSession | null>>): Promise<void> => {
    const [timelineData, recurringData, timerData] = await Promise.all([
      dayStore.getTimeline(PLANNER_DATE_ISO),
      dayStore.getRecurring(PLANNER_DATE_ISO),
      dayStore.getTimerSession(PLANNER_DATE_ISO),
    ]);
    setTimeline(sortByStartTime(timelineData.blocks));
    setRecurring(normalizeRecurring(recurringData.recurring));
    setTimerInner(timerData.session);
  }, []);

  const resetDay = useCallback(async (
    setTimerInner: Dispatch<SetStateAction<TimerSession | null>>,
    clearTimelineEdit: () => void,
  ): Promise<void> => {
    const confirmed = window.confirm(
      "Reset this day? Every task goes back to the list, completions and the timer are cleared, and recurring items return to their set times.",
    );
    if (!confirmed) return;
    await dayStore.resetDay(PLANNER_DATE_ISO);
    await Promise.all([refreshTimelineAndRelated(setTimerInner), refreshTasksFromStore(), refreshEventsFromStore()]);
    clearTimelineEdit();
  }, [refreshEventsFromStore, refreshTasksFromStore, refreshTimelineAndRelated]);

  const clearDay = useCallback(async (
    setTimerInner: Dispatch<SetStateAction<TimerSession | null>>,
    clearTimelineEdit: () => void,
  ): Promise<void> => {
    const confirmed = window.confirm("Clear today's tasks and manually added events, and reset recurring tasks to defaults? Imported calendar events are kept.");
    if (!confirmed) return;
    const clearData = await dayStore.clearDay(PLANNER_DATE_ISO);
    setTasks(mapStoreTasksToClientRows(clearData.tasks));
    setEvents(mapStoreEventsToClientRows(clearData.events));
    setTimeline(sortByStartTime(clearData.timeline));
    setRecurring(normalizeRecurring(clearData.recurring));
    setTimerInner(clearData.session);
    clearTimelineEdit();
  }, []);

  return {
    loading,
    tasks,
    recurring,
    recurringTaskRows,
    recurringCalendarRows,
    events,
    timeline,
    dayStartTime,
    dayEndTime,
    dayEndOptions,
    dateParts,

    setTasks,
    setRecurring,
    setEvents,
    setTimeline,
    setDayStartTime,
    setDayEndTime,

    refreshTasksFromStore,
    refreshEventsFromStore,
    refreshTimelineAndRelated,

    handleDayStartTimeChange,
    handleDayEndTimeChange,
    resetDay,
    clearDay,
  };
}

