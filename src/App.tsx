import { RotateCcw, Trash2 } from "lucide-react";
import type { CSSProperties } from "react";
import { useEffect, useMemo, useState } from "react";
import { buildCalendarItems, countTimelineConflicts } from "./planner/calendar";
import { CalendarSlotEventModal } from "./planner/CalendarSlotEventModal";
import { CalendarSlotTaskModal } from "./planner/CalendarSlotTaskModal";
import {
  PLANNER_DATE_ISO,
  TIME_OPTIONS,
} from "./planner/constants";
import { DayCalendar } from "./planner/DayCalendar";
import {
  sortByStartTime,
} from "./planner/blocks";
import { TimerColumn } from "./planner/TimerColumn";
import type { TimerCardVariant } from "./planner/types";
import {
  formatSelectTime,
  minutesFromDayStart,
  parseHhmmToMinutes,
} from "./planner/time";
import type { TimerSession } from "./types";
import { usePlannerDayState } from "./hooks/usePlannerDayState";
import { useTimerControls } from "./hooks/useTimerControls";
import { useTimelineActions } from "./hooks/useTimelineActions";

function App() {
  const [timer, setTimer] = useState<TimerSession | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const [slotAddEventOpen, setSlotAddEventOpen] = useState<{ startHhmm: string; endHhmm: string; title: string } | null>(null);
  const [slotAddTaskOpen, setSlotAddTaskOpen] = useState<{
    startHhmm: string;
    title: string;
    estimatedPomodoros: number;
  } | null>(null);

  const planner = usePlannerDayState(setTimer);
  const orderedTimeline = useMemo(() => sortByStartTime(planner.timeline), [planner.timeline]);
  const timerControls = useTimerControls({ orderedTimeline, timer, setTimer });
  const timelineActions = useTimelineActions({
    orderedTimeline,
    recurring: planner.recurring,
    setRecurring: planner.setRecurring,
    setTimeline: planner.setTimeline,
    setUnscheduledCount: planner.setUnscheduledCount,
    dayStartTime: planner.dayStartTime,
    dayEndTime: planner.dayEndTime,
    timer,
    setTimer,
    playBlock: timerControls.playBlock,
    refreshTasksFromStore: planner.refreshTasksFromStore,
    refreshEventsFromStore: planner.refreshEventsFromStore,
    refreshTimelineAndRelated: planner.refreshTimelineAndRelated,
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
  const timelineConflictCount = useMemo(() => countTimelineConflicts(calendarItems), [calendarItems]);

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
          <p className="eyebrow">Pomodoro Daily Planner</p>
          <h1>{planner.dateParts.dateText}</h1>
        </div>
        <div className="weekday-badge">{planner.dateParts.weekday}</div>
      </header>

      <section className="execution">
          <div className="timeline panel">
            <div className="section-heading timeline-options-banner" aria-labelledby="timeline-options-heading">
              <h2 id="timeline-options-heading" className="timeline-options-title">Options</h2>
              <div className="timeline-options-toolbar">
                <div className="day-boundary-fields day-boundary-fields--toolbar">
                  <label>
                    <span>Day Start</span>
                    <select value={planner.dayStartTime} onChange={(event) => planner.handleDayStartTimeChange(event.target.value)} aria-label="Day start time">
                      {TIME_OPTIONS.map((time) => (
                        <option key={time} value={time}>{formatSelectTime(PLANNER_DATE_ISO, time)}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Day End</span>
                    <select value={planner.dayEndTime} onChange={(event) => planner.handleDayEndTimeChange(event.target.value)} aria-label="Day end time">
                      {planner.dayEndOptions.map((time) => (
                        <option key={time} value={time}>{formatSelectTime(PLANNER_DATE_ISO, time)}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="section-actions timeline-options-actions">
                  <button type="button" onClick={() => void planner.resetDay(setTimer, timelineActions.clearTimelineEdit)}>
                    <RotateCcw size={18} aria-hidden="true" />
                    <span>Reset Day</span>
                  </button>
                  <button type="button" onClick={() => void planner.clearDay(setTimer, timelineActions.clearTimelineEdit)}>
                    <Trash2 size={18} aria-hidden="true" />
                    <span>Clear Day</span>
                  </button>
                </div>
              </div>
            </div>
            {planner.unscheduledCount > 0 && <p className="warning">{planner.unscheduledCount} tasks could not be fully scheduled.</p>}
            {timelineConflictCount > 0 && (
              <div className="conflict-banner">
                <span>{timelineConflictCount} timeline conflict{timelineConflictCount === 1 ? "" : "s"} detected.</span>
                <button onClick={() => void planner.regenerateTimeline(setTimer, timelineActions.clearTimelineEdit)}>
                  <RotateCcw size={18} aria-hidden="true" />
                  <span>Regenerate Timeline</span>
                </button>
              </div>
            )}
            <DayCalendar
              timer={timer}
              view={{
                calendarBounds,
                calendarHours,
                calendarItems,
                calendarNowLineStyle,
              }}
              actions={{
                ...timelineActions.dayCalendarActions,
                onOpenSlotAddEvent: (draft) => setSlotAddEventOpen(draft),
                onOpenSlotAddTask: (draft) => setSlotAddTaskOpen(draft),
              }}
              edit={timelineActions.dayCalendarEdit}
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
            }}
            taskActions={timelineActions.timerColumnTaskActions}
          />

        </section>
    </main>
  );
}

export default App;
