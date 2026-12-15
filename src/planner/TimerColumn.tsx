import { Apple, Circle, CircleDot, Coffee, GripVertical, Pause, Play, Repeat, RotateCcw, SkipForward, Trash2 } from "lucide-react";
import type { ScheduleBlock, TimerSession } from "../types";
import {
  DEFAULT_RECURRING_CALENDAR_END_TIME,
  DEFAULT_RECURRING_CALENDAR_START_TIME,
  MAX_POMODORO,
  MIN_POMODORO,
} from "./constants";
import { IconActionButton } from "./IconActionButton";
import { clampRecurringPomosForUi } from "./recurring";
import type { EventInput, RecurringItemTimed, TaskInput, TimerCardVariant } from "./types";
import { formatSelectTime, formatTimer } from "./time";
import { focusBlockCountsByTaskId, placementLabel, taskPlacementStatus } from "./taskPlacement";
import { TimerCard } from "./TimerCard";
import { AddTaskForm } from "./timerColumn/AddTaskForm";
import { CompletionToggle } from "./timerColumn/CompletionToggle";
import { PomodoroAdjustButtons } from "./timerColumn/PomodoroAdjustButtons";
import { RowIconButtons } from "./timerColumn/RowIconButtons";

export type TimerColumnTimerState = {
  session: TimerSession | null;
  variant: TimerCardVariant;
  label: string;
  remainingSeconds: number;
  progressPercent: number;
  almostDone: boolean;
};

export type TimerColumnTimerActions = {
  onStartTimer: () => void | Promise<void>;
  onTogglePause: () => void | Promise<void>;
  onResetPomodoroTimer: () => void | Promise<void>;
  onGoToNextBreak: () => void | Promise<void>;
  onSkipToNextFocus: () => void | Promise<void>;
};

export type TimerColumnLists = {
  dateIso: string;
  tasks: TaskInput[];
  recurringTaskRows: RecurringItemTimed[];
  recurringCalendarRows: RecurringItemTimed[];
  events: EventInput[];
  timeline: ScheduleBlock[];
};

export type TimerColumnTaskActions = {
  onAddTask: (title: string, pomodoros: number) => void;
  onMoveTaskBackToList: (taskId: string) => void;
  onAdjustTimelineTaskPomodoros: (serverId: string, delta: number) => void;
  onPromoteAdhocTaskToRecurring: (serverId: string) => void;
  onRemoveAdhocTask: (serverId: string) => void;
  onSetTimelineTaskCompletion: (serverId: string, completed: boolean) => void;
  onAdjustRecurringPomodorosByDelta: (item: RecurringItemTimed, delta: number) => void;
  onDemoteRecurringTaskRow: (id: string) => void;
  onDeleteRecurringTemplateForItem: (templateId: string, title: string) => void;
  onSetTimelineRecurringCompletion: (dailyRecurringRowId: string, completed: boolean) => void;
  onPromoteFixedEventToRecurring: (eventId: string) => void;
  onRemoveFixedEventRow: (serverId: string) => void;
  onDemoteRecurringCalendarRow: (id: string) => void;
};

/** Dragging a task row's handle onto the calendar. */
export type TimerColumnTaskDrag = {
  draggingTaskId: string | null;
  onBeginTaskDrag: (event: React.PointerEvent, task: { taskId: string; title: string; remaining: number }) => void;
  /** A click on the handle; `clickDetail` 0 (Enter or Space) places the task at the next open slot. */
  onActivateTaskHandle: (taskId: string, clickDetail: number) => void;
};

export type TimerColumnProps = {
  timer: TimerColumnTimerState;
  timerActions: TimerColumnTimerActions;
  lists: TimerColumnLists;
  taskActions: TimerColumnTaskActions;
  taskDrag: TimerColumnTaskDrag;
};

export function TimerColumn({ timer, timerActions, lists, taskActions, taskDrag }: TimerColumnProps) {
  const { session, variant, label, remainingSeconds, progressPercent, almostDone } = timer;
  const { onStartTimer, onTogglePause, onResetPomodoroTimer, onGoToNextBreak, onSkipToNextFocus } = timerActions;
  const { dateIso, tasks, recurringTaskRows, recurringCalendarRows, events, timeline } = lists;
  const focusCounts = focusBlockCountsByTaskId(timeline);
  const {
    onAddTask,
    onAdjustTimelineTaskPomodoros,
    onPromoteAdhocTaskToRecurring,
    onRemoveAdhocTask,
    onSetTimelineTaskCompletion,
    onAdjustRecurringPomodorosByDelta,
    onDemoteRecurringTaskRow,
    onDeleteRecurringTemplateForItem,
    onSetTimelineRecurringCompletion,
    onPromoteFixedEventToRecurring,
    onRemoveFixedEventRow,
    onDemoteRecurringCalendarRow,
  } = taskActions;

  return (
    <div className="timeline-timer-column">
      <div className="timeline-timer-sticky">
        <TimerCard
          title={(
            <span className="timer-card-title-with-icon">
              <Apple size={20} aria-hidden="true" />
              Pomodoro Timer
            </span>
          )}
          ariaLabel="Pomodoro timer"
          variant={variant}
          labelText={label}
          timeText={formatTimer(remainingSeconds)}
          progressPercent={progressPercent}
          progressDanger={almostDone}
          stateText={`State: ${session?.state ?? "idle"}`}
          helperText="Break jumps to the next break. Skip moves to the next task (focus). Reset clears elapsed time for this block."
          actions={(
            <>
              <IconActionButton
                ariaLabel="Start timer"
                disabled={!session || session.state === "running"}
                onPress={onStartTimer}
              >
                <Play size={18} aria-hidden="true" />
              </IconActionButton>
              <IconActionButton
                ariaLabel="Pause timer"
                disabled={!session || session.state !== "running"}
                onPress={onTogglePause}
              >
                <Pause size={18} aria-hidden="true" />
              </IconActionButton>
              <IconActionButton
                ariaLabel="Reset pomodoro timer"
                title="Reset"
                disabled={!session || !session.activeBlockId}
                onPress={onResetPomodoroTimer}
              >
                <RotateCcw size={18} aria-hidden="true" />
              </IconActionButton>
              <IconActionButton
                ariaLabel="Go to next break"
                title="Next break"
                disabled={!session}
                onPress={onGoToNextBreak}
              >
                <Coffee size={18} aria-hidden="true" />
              </IconActionButton>
              <IconActionButton
                ariaLabel="Skip to next task"
                title="Skip to next task"
                disabled={!session || !session.activeBlockId}
                onPress={onSkipToNextFocus}
              >
                <SkipForward size={18} aria-hidden="true" />
              </IconActionButton>
            </>
          )}
        />
        <div className="panel timeline-task-list">
          <h4>Today&apos;s Tasks</h4>
          <AddTaskForm onAdd={onAddTask} />
          <ul className="timeline-task-list-items" aria-label="Today's tasks">
            {tasks
              .filter((task) => task.serverId)
              .map((task) => {
                const pomos = task.estimatedPomodoros ?? 1;
                const placement = taskPlacementStatus(task, focusCounts.get(task.serverId as string) ?? 0);
                const markerLabel = placementLabel(placement);
                const canDrag = placement.state === "not_placed" || placement.state === "partial";
                const isDragging = taskDrag.draggingTaskId === task.serverId;
                return (
                  <li
                    key={task.serverId}
                    className={`timeline-task-list-row is-${placement.state.replace("_", "-")}${isDragging ? " is-dragging" : ""}`}
                  >
                    <div className="timeline-task-list-main">
                      <div className="task-title-line">
                        {canDrag && (
                          <button
                            type="button"
                            className="task-drag-handle"
                            aria-label="Drag to calendar"
                            onPointerDown={(event) => taskDrag.onBeginTaskDrag(event, {
                              taskId: task.serverId as string,
                              title: task.title,
                              remaining: placement.total - placement.placed,
                            })}
                            onClick={(event) => taskDrag.onActivateTaskHandle(task.serverId as string, event.detail)}
                          >
                            <GripVertical size={14} aria-hidden="true" />
                          </button>
                        )}
                        <span className={task.status === "completed" ? "timeline-task-title is-completed" : "timeline-task-title"}>
                          {task.title}
                        </span>
                      </div>
                      {markerLabel && (
                        <span className={`task-placement-marker is-${placement.state.replace("_", "-")}`}>
                          {placement.state === "partial"
                            ? <CircleDot size={12} aria-hidden="true" />
                            : <Circle size={12} aria-hidden="true" />}
                          {markerLabel}
                        </span>
                      )}
                      <PomodoroAdjustButtons
                        disableAdd={pomos >= MAX_POMODORO}
                        disableRemove={pomos <= MIN_POMODORO}
                        onAdd={() => onAdjustTimelineTaskPomodoros(task.serverId as string, 1)}
                        onRemove={() => onAdjustTimelineTaskPomodoros(task.serverId as string, -1)}
                      />
                    </div>
                    <RowIconButtons
                      actions={[
                        {
                          ariaLabel: "Make recurring",
                          title: placement.placed === 0 ? "Put it on the calendar first" : "Make recurring",
                          disabled: placement.placed === 0,
                          onPress: () => onPromoteAdhocTaskToRecurring(task.serverId as string),
                          icon: <Repeat size={16} aria-hidden="true" />,
                        },
                        {
                          ariaLabel: "Remove task",
                          title: "Remove task",
                          onPress: () => onRemoveAdhocTask(task.serverId as string),
                          icon: <Trash2 size={16} aria-hidden="true" />,
                        },
                      ]}
                    />
                    <CompletionToggle
                      completed={task.status === "completed"}
                      onSetCompleted={(completed) => onSetTimelineTaskCompletion(task.serverId as string, completed)}
                    />
                  </li>
                );
              })}
            {recurringTaskRows.map((item) => {
              const pomos = clampRecurringPomosForUi(item.estimatedPomodoros);
              return (
                <li key={`recurring-${item.id}`} className="timeline-task-list-row is-recurring">
                  <div className="timeline-task-list-main">
                    <span
                      className={
                        item.isCompleted
                          ? "timeline-task-title is-completed is-recurring"
                          : "timeline-task-title is-recurring"
                      }
                    >
                      {item.titleSnapshot}
                    </span>
                    <PomodoroAdjustButtons
                      disableAdd={pomos >= MAX_POMODORO}
                      disableRemove={pomos <= MIN_POMODORO}
                      onAdd={() => onAdjustRecurringPomodorosByDelta(item, 1)}
                      onRemove={() => onAdjustRecurringPomodorosByDelta(item, -1)}
                    />
                  </div>
                  <RowIconButtons
                    actions={[
                      {
                        ariaLabel: "Stop repeating (keep as a one-off task today)",
                        title: "Stop repeating (keeps as a one-off for today)",
                        ariaPressed: true,
                        className: "timeline-row-icon-btn timeline-row-repeat-on",
                        onPress: () => onDemoteRecurringTaskRow(item.id),
                        icon: <Repeat size={16} aria-hidden="true" />,
                      },
                      {
                        ariaLabel: "Remove recurring task",
                        title: "Remove recurring task",
                        onPress: () => onDeleteRecurringTemplateForItem(item.recurringTemplateId, item.titleSnapshot),
                        icon: <Trash2 size={16} aria-hidden="true" />,
                      },
                    ]}
                  />
                  <CompletionToggle
                    completed={item.isCompleted}
                    onSetCompleted={(completed) => onSetTimelineRecurringCompletion(item.id, completed)}
                  />
                </li>
              );
            })}
          </ul>
          <h4>Calendar events</h4>
          <ul className="timeline-task-list-items" aria-label="Calendar events">
            {events
              .filter((ev) => ev.serverId)
              .map((ev) => (
                <li key={ev.serverId} className="timeline-task-list-row timeline-event-row">
                  <div className="timeline-task-list-main">
                    <span className="timeline-task-title">{ev.title}</span>
                    <span className="timeline-event-time">
                      {formatSelectTime(dateIso, ev.startTime)}–{formatSelectTime(dateIso, ev.endTime)}
                    </span>
                  </div>
                  <RowIconButtons
                    actions={[
                      ...(ev.imported
                        ? []
                        : [
                            {
                              ariaLabel: "Make recurring",
                              title: "Make recurring",
                              onPress: () => onPromoteFixedEventToRecurring(ev.serverId as string),
                              icon: <Repeat size={16} aria-hidden="true" />,
                            },
                          ]),
                      {
                        ariaLabel: "Remove event from calendar",
                        title: "Remove from calendar",
                        onPress: () => onRemoveFixedEventRow(ev.serverId as string),
                        icon: <Trash2 size={16} aria-hidden="true" />,
                      },
                    ]}
                  />
                  <div className="timeline-task-actions" aria-hidden="true" />
                </li>
              ))}
            {recurringCalendarRows.map((item) => (
              <li key={`cal-rec-${item.id}`} className="timeline-task-list-row is-recurring timeline-event-row">
                <div className="timeline-task-list-main">
                  <span
                    className={
                      item.isCompleted
                        ? "timeline-task-title is-completed is-recurring"
                        : "timeline-task-title is-recurring"
                    }
                  >
                    {item.titleSnapshot}
                  </span>
                  <span className="timeline-event-time">
                    {formatSelectTime(dateIso, item.startTimeSnapshotHhmm ?? DEFAULT_RECURRING_CALENDAR_START_TIME)}
                    –
                    {formatSelectTime(dateIso, item.endTimeSnapshotHhmm ?? DEFAULT_RECURRING_CALENDAR_END_TIME)}
                  </span>
                </div>
                <RowIconButtons
                  actions={[
                    {
                      ariaLabel: "Stop repeating",
                      title: "Stop repeating (keeps as a one-off event today)",
                      ariaPressed: true,
                      className: "timeline-row-icon-btn timeline-row-repeat-on",
                      onPress: () => onDemoteRecurringCalendarRow(item.id),
                      icon: <Repeat size={16} aria-hidden="true" />,
                    },
                    {
                      ariaLabel: "Remove recurring event",
                      title: "Remove recurring event",
                      onPress: () => onDeleteRecurringTemplateForItem(item.recurringTemplateId, item.titleSnapshot),
                      icon: <Trash2 size={16} aria-hidden="true" />,
                    },
                  ]}
                />
                <CompletionToggle
                  completed={item.isCompleted}
                  onSetCompleted={(completed) => onSetTimelineRecurringCompletion(item.id, completed)}
                />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
