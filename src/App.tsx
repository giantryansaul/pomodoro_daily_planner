import type { CSSProperties } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildCalendarItems, conflictingItemIds, findTimelineConflicts } from "./planner/calendar";
import { OverlapNotice } from "./planner/OverlapNotice";
import { overlappingTasks } from "./planner/overlaps";
import { CalendarSlotEventModal } from "./planner/CalendarSlotEventModal";
import { CalendarSlotTaskModal } from "./planner/CalendarSlotTaskModal";
import { PLANNER_DATE_ISO } from "./planner/constants";
import { keyboardPlacementStartIso, nextOpenSlotBand } from "./planner/nextSlotBand";
import { busyRangesFromTimeline, nextOpenSlot } from "./planner/placement";
import { firstTaskWithRoom, focusBlockCountsByTaskId } from "./planner/taskPlacement";
import { DayCalendar, type GhostPomodoro } from "./planner/DayCalendar";
import { useListTaskDrag } from "./planner/dayCalendar/useListTaskDrag";
import {
  sortByStartTime,
} from "./planner/blocks";
import { TimerColumn } from "./planner/TimerColumn";
import type { TimerCardVariant } from "./planner/types";
import {
  formatTime,
  isoAtDateHhmm,
  minutesFromDayStart,
  parseHhmmToMinutes,
} from "./planner/time";
import type { TimerSession } from "./types";
import { usePlannerDayState } from "./hooks/usePlannerDayState";
import { useBlockCompletion } from "./hooks/useBlockCompletion";
import { useTimerControls } from "./hooks/useTimerControls";
import { useTimelineActions } from "./hooks/useTimelineActions";
import { useCalendarImport } from "./hooks/useCalendarImport";
import { ImportCalendarDialog } from "./calendarImport/ImportCalendarDialog";
import { formatImportStatus } from "./calendarImport/importFlow";
import { GitHubLink } from "./GitHubLink";
import { OptionsMenu } from "./OptionsMenu";
import { useTheme } from "./theme";

function App() {
  const [timer, setTimer] = useState<TimerSession | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const { theme, setTheme } = useTheme();

  const [slotAddEventOpen, setSlotAddEventOpen] = useState<{ startHhmm: string; endHhmm: string; title: string } | null>(null);
  const [slotAddTaskOpen, setSlotAddTaskOpen] = useState<{
    startHhmm: string;
    title: string;
    estimatedPomodoros: number;
  } | null>(null);

  const calendarGridRef = useRef<HTMLDivElement | null>(null);
  const planner = usePlannerDayState(setTimer);
  const orderedTimeline = useMemo(() => sortByStartTime(planner.timeline), [planner.timeline]);
  const { completeBlock, completeTimedOutBlock } = useBlockCompletion({
    orderedTimeline,
    setRecurring: planner.setRecurring,
    setTimeline: planner.setTimeline,
    timer,
    setTimer,
    refreshTasksFromStore: planner.refreshTasksFromStore,
    refreshTimelineAndRelated: planner.refreshTimelineAndRelated,
  });
  const timerControls = useTimerControls({ orderedTimeline, timer, setTimer, completeTimedOutBlock });
  const timelineActions = useTimelineActions({
    recurring: planner.recurring,
    setRecurring: planner.setRecurring,
    setTimeline: planner.setTimeline,
    dayEndTime: planner.dayEndTime,
    setTimer,
    playBlock: timerControls.playBlock,
    completeBlock,
    refreshTasksFromStore: planner.refreshTasksFromStore,
    refreshEventsFromStore: planner.refreshEventsFromStore,
    refreshTimelineAndRelated: planner.refreshTimelineAndRelated,
  });

  const calendarImport = useCalendarImport({
    events: planner.events,
    setTimer,
    refreshEventsFromStore: planner.refreshEventsFromStore,
    refreshTimelineAndRelated: planner.refreshTimelineAndRelated,
    clearTimelineEdit: timelineActions.clearTimelineEdit,
  });

  const pomodoroTimerVariant = timerControls.timerUi.variant as TimerCardVariant;
  const pomodoroTimerLabel = timerControls.timerUi.label;

  const calendarBounds = useMemo(() => {
    const blockStarts = orderedTimeline.map((block) => minutesFromDayStart(block.startTimeIso));
    const blockEnds = orderedTimeline.map((block) => minutesFromDayStart(block.endTimeIso));
    const selectedStartMinutes = parseHhmmToMinutes(planner.dayStartTime);
    const selectedEndMinutes = parseHhmmToMinutes(planner.dayEndTime);
    const minBlockStart = blockStarts.length > 0 ? Math.min(...blockStarts) : selectedStartMinutes;
    const maxBlockEnd = blockEnds.length > 0 ? Math.max(...blockEnds) : selectedEndMinutes;
    const startHour = Math.min(Math.floor(selectedStartMinutes / 60), Math.floor(Math.min(minBlockStart, selectedStartMinutes) / 60));
    const endHour = Math.max(Math.ceil(selectedEndMinutes / 60), Math.ceil(Math.max(maxBlockEnd, selectedEndMinutes) / 60));
    const clampedEndHour = Math.max(startHour + 1, endHour);
    return { startHour, endHour: clampedEndHour, totalMinutes: (clampedEndHour - startHour) * 60 };
  }, [orderedTimeline, planner.dayEndTime, planner.dayStartTime]);
  const calendarHours = useMemo(
    () => Array.from({ length: calendarBounds.endHour - calendarBounds.startHour + 1 }, (_, index) => calendarBounds.startHour + index),
    [calendarBounds.endHour, calendarBounds.startHour],
  );
  const calendarItems = useMemo(() => buildCalendarItems(orderedTimeline), [orderedTimeline]);
  const timelineConflicts = useMemo(() => findTimelineConflicts(calendarItems), [calendarItems]);
  const conflictItemIds = useMemo(() => conflictingItemIds(timelineConflicts), [timelineConflicts]);
  const importedEventIds = useMemo(
    () => new Set(planner.events.filter((e) => e.imported && e.serverId).map((e) => e.serverId as string)),
    [planner.events],
  );

  const dayEndIso = isoAtDateHhmm(PLANNER_DATE_ISO, planner.dayEndTime);
  const overlaps = useMemo(
    () => overlappingTasks({
      conflicts: timelineConflicts,
      timeline: planner.timeline,
      nowMs: nowTick,
      dayEndMs: new Date(dayEndIso).getTime(),
    }),
    [dayEndIso, nowTick, planner.timeline, timelineConflicts],
  );
  const brokenItems = useMemo(() => timelineConflicts.filter((conflict) => !conflict.other), [timelineConflicts]);
  const { listDrag, beginListTaskDrag } = useListTaskDrag({
    calendarGridRef,
    calendarBounds,
    timeline: planner.timeline,
    dateIso: PLANNER_DATE_ISO,
    dayEndIso,
    onDrop: timelineActions.placeDraggedTask,
  });
  const openSlot = useMemo(
    () => nextOpenSlot({
      nowMs: nowTick,
      dayStartMs: new Date(isoAtDateHhmm(PLANNER_DATE_ISO, planner.dayStartTime)).getTime(),
      dayEndMs: new Date(dayEndIso).getTime(),
      busy: busyRangesFromTimeline(planner.timeline),
    }),
    [dayEndIso, nowTick, planner.dayStartTime, planner.timeline],
  );
  const nextSlotProp = useMemo(
    () => nextOpenSlotBand(openSlot, firstTaskWithRoom(planner.tasks, focusBlockCountsByTaskId(planner.timeline))),
    [openSlot, planner.tasks, planner.timeline],
  );
  const { placeDraggedTask } = timelineActions;
  /** Enter or Space on a task's drag handle places it at the next open slot, as the band's click does. */
  const placeTaskFromKeyboard = useCallback((taskId: string, clickDetail: number) => {
    const startIso = keyboardPlacementStartIso(clickDetail, openSlot);
    if (startIso) void placeDraggedTask(taskId, startIso);
  }, [openSlot, placeDraggedTask]);
  const nextOpenSlotForCalendar = useMemo(
    () => nextSlotProp && {
      startIso: nextSlotProp.startIso,
      endIso: nextSlotProp.endIso,
      taskTitle: nextSlotProp.taskTitle,
      onPlace: () => void placeDraggedTask(nextSlotProp.taskId, nextSlotProp.startIso),
    },
    [nextSlotProp, placeDraggedTask],
  );
  const ghostPomodoros = useMemo((): GhostPomodoro[] => {
    if (!listDrag?.preview) return [];
    return listDrag.preview.placed.map((pomodoro) => ({
      startIso: new Date(pomodoro.focusStartMs).toISOString(),
      endIso: new Date(pomodoro.breakEndMs).toISOString(),
      label: listDrag.title,
    }));
  }, [listDrag]);
  const unplacedCount = listDrag?.preview?.unplacedCount ?? 0;
  const ghostNote = unplacedCount > 0 ? `${unplacedCount} won't fit before ${formatTime(dayEndIso)}` : null;

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const calendarNowLineStyle = useMemo((): CSSProperties | null => {
    const now = new Date(nowTick);
    const minutesFromMidnight = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const rangeStartMin = calendarBounds.startHour * 60;
    const rangeEndMin = calendarBounds.endHour * 60;
    if (minutesFromMidnight < rangeStartMin || minutesFromMidnight > rangeEndMin) return null;
    const offsetMin = minutesFromMidnight - rangeStartMin;
    const topPct = (offsetMin / calendarBounds.totalMinutes) * 100;
    return { top: `${topPct}%` };
  }, [calendarBounds.endHour, calendarBounds.startHour, calendarBounds.totalMinutes, nowTick]);

  if (planner.loading) {
    return <main className="app"><p>Loading today&apos;s plan...</p></main>;
  }

  return (
    <main className="app">
      <header className="app-header">
        <div>
          <p className="eyebrow"><span aria-hidden="true">🍎</span> Pom Day</p>
          <h1>{planner.dateParts.dateText}</h1>
        </div>
        <div className="app-header-end">
          <p className="app-weekday">{planner.dateParts.weekday}</p>
          <GitHubLink />
        </div>
      </header>

      <section className="execution">
          <div className="timeline panel">
            <OverlapNotice
              tasks={overlaps}
              broken={brokenItems}
              onMove={(moves) => void timelineActions.moveOverlappingSessions(moves)}
              onRemoveFromCalendar={(taskId) => void timelineActions.moveTaskBackToList(taskId)}
            />
            <DayCalendar
              calendarGridRef={calendarGridRef}
              timer={timer}
              view={{
                calendarBounds,
                calendarHours,
                calendarItems,
                calendarNowLineStyle,
                conflictItemIds,
                importedEventIds,
                dayEndTime: planner.dayEndTime,
              }}
              actions={{
                ...timelineActions.dayCalendarActions,
                onOpenSlotAddEvent: (draft) => setSlotAddEventOpen(draft),
                onOpenSlotAddTask: (draft) => setSlotAddTaskOpen(draft),
              }}
              edit={timelineActions.dayCalendarEdit}
              listDragActive={listDrag != null}
              ghostPomodoros={ghostPomodoros}
              ghostNote={ghostNote}
              nextOpenSlot={nextOpenSlotForCalendar}
            />

          </div>


          {slotAddEventOpen && (
            <CalendarSlotEventModal
              draft={slotAddEventOpen}
              onChange={(patch) =>
                setSlotAddEventOpen((current) => (current ? { ...current, ...patch } : current))
              }
              onCancel={() => setSlotAddEventOpen(null)}
              onSubmit={() => void (async () => {
                await timelineActions.submitCalendarSlotEvent(slotAddEventOpen);
                setSlotAddEventOpen(null);
              })()}
            />
          )}

          {slotAddTaskOpen && (
            <CalendarSlotTaskModal
              draft={slotAddTaskOpen}
              onChange={(patch) =>
                setSlotAddTaskOpen((current) => (current ? { ...current, ...patch } : current))
              }
              onCancel={() => setSlotAddTaskOpen(null)}
              onSubmit={() => void (async () => {
                await timelineActions.submitCalendarSlotTask(slotAddTaskOpen);
                setSlotAddTaskOpen(null);
              })()}
            />
          )}

          {calendarImport.dialog && (
            <ImportCalendarDialog
              dialog={calendarImport.dialog}
              onChange={calendarImport.updateDialog}
              onCancel={calendarImport.cancelImport}
              onConfirm={() => void calendarImport.confirmImport()}
            />
          )}

          <TimerColumn
            timer={{
              session: timer,
              variant: pomodoroTimerVariant,
              label: pomodoroTimerLabel,
              remainingSeconds: timerControls.timerUi.remainingSeconds,
              progressPercent: timerControls.timerUi.progressPercent,
              almostDone: timerControls.timerUi.almostDone,
            }}
            timerActions={{
              onStartTimer: timerControls.startTimer,
              onTogglePause: timerControls.togglePause,
              onResetPomodoroTimer: timerControls.resetPomodoroTimer,
              onGoToNextBreak: timerControls.goToNextBreak,
              onSkipToNextFocus: timerControls.skipToNextFocus,
            }}
            lists={{
              dateIso: PLANNER_DATE_ISO,
              tasks: planner.tasks,
              recurringTaskRows: planner.recurringTaskRows,
              recurringCalendarRows: planner.recurringCalendarRows,
              events: planner.events,
              timeline: planner.timeline,
            }}
            taskActions={timelineActions.timerColumnTaskActions}
            taskDrag={{
              draggingTaskId: listDrag?.taskId ?? null,
              onBeginTaskDrag: beginListTaskDrag,
              onActivateTaskHandle: placeTaskFromKeyboard,
            }}
          />

        </section>

      <OptionsMenu
        dayStartTime={planner.dayStartTime}
        dayEndTime={planner.dayEndTime}
        dayEndOptions={planner.dayEndOptions}
        onDayStartTimeChange={planner.handleDayStartTimeChange}
        onDayEndTimeChange={planner.handleDayEndTimeChange}
        theme={theme}
        onThemeChange={setTheme}
        onResetDay={() => void planner.resetDay(setTimer, timelineActions.clearTimelineEdit)}
        onClearDay={() => void planner.clearDay(setTimer, timelineActions.clearTimelineEdit)}
        importStatus={
          calendarImport.status.lastImportedAt
            ? formatImportStatus(calendarImport.status.lastImportedAt, calendarImport.status.todayCount)
            : null
        }
        onImportFile={(file) => void calendarImport.chooseFile(file)}
        onRemoveImported={() => void calendarImport.removeImported()}
        importNotice={calendarImport.notice}
        onDismissImportNotice={calendarImport.clearNotice}
      />
    </main>
  );
}

export default App;
