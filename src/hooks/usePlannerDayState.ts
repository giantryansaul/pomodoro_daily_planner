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
import { mapStoreEventsToClientRows, mapStoreTasksToClientRows } from "../planner/bootstrapMappers";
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
  unscheduledCount: number;
  dayStartTime: string;
  dayEndTime: string;
  dayEndOptions: string[];
  dateParts: { weekday: string; dateText: string };

  setTasks: Dispatch<SetStateAction<TaskInput[]>>;
  setRecurring: Dispatch<SetStateAction<RecurringItemTimed[]>>;
  setEvents: Dispatch<SetStateAction<EventInput[]>>;
  setTimeline: Dispatch<SetStateAction<Block[]>>;
  setUnscheduledCount: Dispatch<SetStateAction<number>>;
  setDayStartTime: Dispatch<SetStateAction<string>>;
  setDayEndTime: Dispatch<SetStateAction<string>>;

  refreshTasksFromStore: () => Promise<void>;
  refreshEventsFromStore: () => Promise<void>;
  refreshTimelineAndRelated: (setTimer: Dispatch<SetStateAction<TimerSession | null>>) => Promise<void>;

  handleDayStartTimeChange: (nextStartTime: string) => void;
  handleDayEndTimeChange: (nextEndTime: string) => void;
  regenerateTimeline: (setTimer: Dispatch<SetStateAction<TimerSession | null>>, clearTimelineEdit: () => void) => Promise<void>;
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
  const [unscheduledCount, setUnscheduledCount] = useState(0);

  const { loadDay, loading } = useDayBootstrap({
    setTasks,
    setRecurring,
    setEvents,
    setTimeline,
    setTimer,
    setUnscheduledCount,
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
      return ev.events.map((event) => ({
        clientId: clientIdByServerId.get(event.id) ?? newClientId(),
        serverId: event.id,
        title: event.title,
        startTime: event.startTimeIso.slice(11, 16),
        endTime: event.endTimeIso.slice(11, 16),
      }));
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

  const runDayRebuild = useCallback(async (
    endpoint: "generate-plan" | "regenerate" | "reset-and-generate",
    setTimerInner: Dispatch<SetStateAction<TimerSession | null>>,
    clearTimelineEdit: () => void,
  ): Promise<void> => {
    const plannerWindow = { dayStartTimeHhmm: dayStartTime, dayEndTimeHhmm: dayEndTime };
    const planData =
      endpoint === "reset-and-generate"
        ? await dayStore.resetAndGenerate(PLANNER_DATE_ISO, plannerWindow)
        : endpoint === "regenerate"
          ? await dayStore.regenerateTimeline(PLANNER_DATE_ISO, plannerWindow)
          : await dayStore.generatePlan(PLANNER_DATE_ISO, plannerWindow);
    setUnscheduledCount(planData.unscheduledTasks.length);
    const [timelineData, recurringData, timerData] = await Promise.all([
      dayStore.getTimeline(PLANNER_DATE_ISO),
      dayStore.getRecurring(PLANNER_DATE_ISO),
      dayStore.getTimerSession(PLANNER_DATE_ISO),
    ]);
    setTimeline(sortByStartTime(timelineData.blocks));
    setRecurring(normalizeRecurring(recurringData.recurring));
    setTimerInner(timerData.session);
    await refreshTasksFromStore();
    await refreshEventsFromStore();
    clearTimelineEdit();
  }, [dayEndTime, dayStartTime, refreshEventsFromStore, refreshTasksFromStore]);

  const regenerateTimeline = useCallback(async (
    setTimerInner: Dispatch<SetStateAction<TimerSession | null>>,
    clearTimelineEdit: () => void,
  ): Promise<void> => {
    await runDayRebuild("regenerate", setTimerInner, clearTimelineEdit);
  }, [runDayRebuild]);

  const resetDay = useCallback(async (
    setTimerInner: Dispatch<SetStateAction<TimerSession | null>>,
    clearTimelineEdit: () => void,
  ): Promise<void> => {
    const confirmed = window.confirm("Reset this day and regenerate the timeline from scratch?");
    if (!confirmed) return;
    await runDayRebuild("reset-and-generate", setTimerInner, clearTimelineEdit);
  }, [runDayRebuild]);

  const clearDay = useCallback(async (
    setTimerInner: Dispatch<SetStateAction<TimerSession | null>>,
    clearTimelineEdit: () => void,
  ): Promise<void> => {
    const confirmed = window.confirm("Clear today's tasks and events, and reset recurring tasks to defaults?");
    if (!confirmed) return;
    const clearData = await dayStore.clearDay(PLANNER_DATE_ISO);
    setTasks([]);
    setEvents([]);
    setTimeline([]);
    setRecurring(normalizeRecurring(clearData.recurring));
    setTimerInner(clearData.session);
    setUnscheduledCount(0);
    clearTimelineEdit();
    const planData = await dayStore.generatePlan(PLANNER_DATE_ISO, { dayStartTimeHhmm: dayStartTime, dayEndTimeHhmm: dayEndTime });
    setUnscheduledCount(planData.unscheduledTasks.length);
    const [timelineData, tasksReload, recurringReload, eventsReload, timerReload] = await Promise.all([
      dayStore.getTimeline(PLANNER_DATE_ISO),
      dayStore.getTasks(PLANNER_DATE_ISO),
      dayStore.getRecurring(PLANNER_DATE_ISO),
      dayStore.getEvents(PLANNER_DATE_ISO),
      dayStore.getTimerSession(PLANNER_DATE_ISO),
    ]);
    setTimeline(sortByStartTime(timelineData.blocks));
    setTasks(mapStoreTasksToClientRows(tasksReload.tasks));
    setRecurring(normalizeRecurring(recurringReload.recurring));
    setEvents(mapStoreEventsToClientRows(eventsReload.events));
    setTimerInner(timerReload.session);
  }, [dayEndTime, dayStartTime]);

  return {
    loading,
    tasks,
    recurring,
    recurringTaskRows,
    recurringCalendarRows,
    events,
    timeline,
    unscheduledCount,
    dayStartTime,
    dayEndTime,
    dayEndOptions,
    dateParts,

    setTasks,
    setRecurring,
    setEvents,
    setTimeline,
    setUnscheduledCount,
    setDayStartTime,
    setDayEndTime,

    refreshTasksFromStore,
    refreshEventsFromStore,
    refreshTimelineAndRelated,

    handleDayStartTimeChange,
    handleDayEndTimeChange,
    regenerateTimeline,
    resetDay,
    clearDay,
  };
}

