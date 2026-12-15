import { Apple, CalendarArrowDown, CalendarDays, Check, Coffee, Pencil, Play, Repeat, RotateCcw, Trash2, Undo2, X } from "lucide-react";
import type { CSSProperties } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ScheduleBlock as Block } from "../types";
import type { TimerSession } from "../types";
import {
  calendarItemStyleResolved,
  calendarSpanStyle,
  previewTimeRange,
} from "./calendarItemLayout";
import { HOUR_HEIGHT_PX, MIN_EVENT_DURATION_MIN } from "./constants";
import { IconActionButton } from "./IconActionButton";
import type { CalendarBoundsRect, CalendarItem, TimelineEditDraft } from "./types";
import { blockClass, calendarDeleteActionLabel, isNonPomodoroTimelineBlock, showsBackToList } from "./blocks";
import { slotOffersAddTask } from "./calendar";
import { FOCUS_MINUTES } from "./placement";
import { addMinutesIso, clampEventEndTime, formatHourLabelPlanner, formatMinutesToHhmm, formatTime, parseHhmmToMinutes } from "./time";
import { useCalendarEventResize } from "./dayCalendar/useCalendarEventResize";
import { useCalendarMoveDrag } from "./dayCalendar/useCalendarMoveDrag";
import { useEmptySlotPopover } from "./dayCalendar/useEmptySlotPopover";

/** DOM id of a calendar item, so other parts of the page can scroll to it. */
export function calendarItemDomId(itemId: string): string {
  return `calendar-item-${itemId}`;
}

export type DayCalendarView = {
  calendarBounds: CalendarBoundsRect;
  calendarHours: number[];
  calendarItems: CalendarItem[];
  calendarNowLineStyle?: CSSProperties | null;
  /** Items that overlap something they should not; drawn with a red outline. */
  conflictItemIds?: ReadonlySet<string>;
  /** Fixed-event ids that came from a calendar file; their times are locked. */
  importedEventIds: ReadonlySet<string>;
  /** The day end ("HH:MM"); empty slots at or after it offer only "Add event". */
  dayEndTime: string;
};

export type DayCalendarEdit = {
  editingTimelineBlockId: string | null;
  timelineEditDraft: TimelineEditDraft;
  setTimelineEditDraft: Dispatch<SetStateAction<TimelineEditDraft>>;
  onBeginTimelineEdit: (block: Block) => void;
  onSaveTimelineEdit: (block: Block) => Promise<void>;
  onCancelTimelineEdit: () => void;
};

export type DayCalendarActions = {
  onPlayBlock: (blockId: string) => Promise<void>;
  onCompleteBlock: (blockId: string) => Promise<void>;
  onRevertBlock: (blockId: string) => Promise<void>;
  onCalendarRepeatClick: (block: Block) => Promise<void>;
  onRemoveCalendarBlock: (block: Block) => Promise<void>;
  onMoveTaskBackToList: (taskId: string) => void;
  onCommitCalendarMove: (item: CalendarItem, deltaMinutes: number) => Promise<void>;
  onCommitEventResize: (block: Block, finalEndIso: string) => Promise<void>;
  onOpenSlotAddEvent: (draft: { title: string; startHhmm: string; endHhmm: string }) => void;
  onOpenSlotAddTask: (draft: { startHhmm: string; title: string; estimatedPomodoros: number }) => void;
};

/** A see-through preview of a pomodoro that a drag would place; `endIso` is the end of its break. */
export type GhostPomodoro = { startIso: string; endIso: string; label: string };

export type DayCalendarProps = {
  /** The grid element; owned by App so a drag from the task list can measure it too. */
  calendarGridRef: RefObject<HTMLDivElement | null>;
  timer: TimerSession | null;
  view: DayCalendarView;
  edit: DayCalendarEdit;
  actions: DayCalendarActions;
  /** True for the whole of a drag from the task list, even while the pointer is off the grid. */
  listDragActive: boolean;
  ghostPomodoros: GhostPomodoro[];
  /** Shown while some of the dragged task's pomodoros would not fit before the day ends. */
  ghostNote: string | null;
  /** Soft band over the next open slot; clicking it places the next unplaced task there. */
  nextOpenSlot: { startIso: string; endIso: string; taskTitle: string; onPlace: () => void } | null;
};

export function DayCalendar({
  calendarGridRef,
  timer,
  view,
  edit,
  actions,
  listDragActive,
  ghostPomodoros,
  ghostNote,
  nextOpenSlot,
}: DayCalendarProps) {
  const { calendarBounds, calendarHours, calendarItems, calendarNowLineStyle = null, conflictItemIds, importedEventIds, dayEndTime } = view;
  const {
    editingTimelineBlockId,
    timelineEditDraft,
    setTimelineEditDraft,
    onBeginTimelineEdit,
    onSaveTimelineEdit,
    onCancelTimelineEdit,
  } = edit;
  const {
    onPlayBlock,
    onCompleteBlock,
    onRevertBlock,
    onCalendarRepeatClick,
    onRemoveCalendarBlock,
    onMoveTaskBackToList,
    onCommitCalendarMove,
    onCommitEventResize,
    onOpenSlotAddEvent,
    onOpenSlotAddTask,
  } = actions;

  const interactionsDisabled = Boolean(editingTimelineBlockId);

  const { calendarMoveDrag, beginCalendarBlockMove } = useCalendarMoveDrag({
    calendarGridRef,
    calendarBounds,
    disabled: interactionsDisabled,
    onCommitCalendarMove,
  });

  const { calendarResize, beginCalendarEventResize } = useCalendarEventResize({
    calendarGridRef,
    calendarBounds,
    disabled: interactionsDisabled,
    onCommitEventResize,
  });

  const {
    emptySlotPopover,
    emptySlotBandMetrics,
    handleCalendarGridPointerMove,
    handleCalendarGridPointerLeave,
    dismissEmptySlotPopover,
  } = useEmptySlotPopover({
    calendarGridRef,
    calendarBounds,
    calendarItems,
    disabled: interactionsDisabled || calendarMoveDrag != null || calendarResize != null || listDragActive,
  });

  return (
    <div
      className="calendar-shell"
      style={{ height: `${(calendarBounds.totalMinutes / 60) * HOUR_HEIGHT_PX}px` }}
    >
      <div className="calendar-axis" data-testid="calendar-axis">
        {calendarHours.map((hour) => (
          <div key={hour} className="calendar-hour" style={{ top: `${((hour - calendarBounds.startHour) * 60 / calendarBounds.totalMinutes) * 100}%` }}>
            {formatHourLabelPlanner(hour)}
          </div>
        ))}
      </div>
      <div
        ref={calendarGridRef}
        className="calendar-grid"
        role="group"
        aria-label="Day calendar"
        onPointerMove={handleCalendarGridPointerMove}
        onPointerLeave={handleCalendarGridPointerLeave}
      >
        {calendarHours.map((hour) => (
          <div
            key={hour}
            className="calendar-line"
            style={{ top: `${((hour - calendarBounds.startHour) * 60 / calendarBounds.totalMinutes) * 100}%` }}
          />
        ))}
        {calendarNowLineStyle && (
          <div className="calendar-now-line" style={calendarNowLineStyle} aria-hidden="true" />
        )}
        {emptySlotPopover && emptySlotBandMetrics && emptySlotBandMetrics.heightPct > 0 && (
          <div
            key={emptySlotPopover.sliceStartMin}
            className="calendar-empty-slot-actions"
            style={{
              position: "absolute",
              left: "0.75rem",
              top: `${emptySlotBandMetrics.topPct}%`,
              height: `${emptySlotBandMetrics.heightPct}%`,
              width: "min(18rem, calc(100% - 1.5rem))",
              zIndex: 6,
            }}
          >
            <button
              type="button"
              className="calendar-slot-action-btn"
              onClick={() => {
                dismissEmptySlotPopover();
                const start = emptySlotPopover.startHhmm;
                const rawEnd = formatMinutesToHhmm(parseHhmmToMinutes(start) + MIN_EVENT_DURATION_MIN);
                onOpenSlotAddEvent({
                  title: "",
                  startHhmm: start,
                  endHhmm: clampEventEndTime(start, rawEnd),
                });
              }}
            >
              Add event
            </button>
            {slotOffersAddTask(emptySlotPopover.sliceStartMin, dayEndTime) && (
              <button
                type="button"
                className="calendar-slot-action-btn"
                onClick={() => {
                  dismissEmptySlotPopover();
                  onOpenSlotAddTask({
                    title: "",
                    startHhmm: emptySlotPopover.startHhmm,
                    estimatedPomodoros: 1,
                  });
                }}
              >
                Add task
              </button>
            )}
          </div>
        )}
        {nextOpenSlot && (
          <button
            type="button"
            className={`calendar-next-slot${listDragActive ? " is-list-dragging" : ""}`}
            style={calendarSpanStyle(nextOpenSlot.startIso, nextOpenSlot.endIso, calendarBounds)}
            title={`Next open slot · ${nextOpenSlot.taskTitle}`}
            onPointerMove={(event) => {
              // The band is not an empty slot: keep the grid's hover handler from opening the add popover over it.
              event.stopPropagation();
              dismissEmptySlotPopover();
            }}
            onClick={() => {
              dismissEmptySlotPopover();
              nextOpenSlot.onPlace();
            }}
          >
            {`Next open slot · ${nextOpenSlot.taskTitle}`}
          </button>
        )}
        {calendarItems.map((item) => {
          const block = item.block;
          const isActive = timer?.activeBlockId === block.id || timer?.activeBlockId === item.breakBlock?.id;
          const isImported =
            block.blockType === "fixed_event"
            && Boolean(block.sourceEventId)
            && importedEventIds.has(block.sourceEventId as string);
          const previewRange = previewTimeRange(item, calendarMoveDrag, calendarResize);
          const canMove = !isImported && editingTimelineBlockId !== block.id;
          const showResize =
            (block.blockType === "fixed_event" || block.blockType === "recurring_event")
            && !isImported
            && editingTimelineBlockId !== block.id;
          const isRecurringBlock = Boolean(block.sourceDailyRecurringId) || block.blockType === "recurring_event";
          const repeatActive = isRecurringBlock;
          // Sharing the width with what it overlaps, so there is only room for the essentials.
          const isNarrow = item.laneCount > 1 && editingTimelineBlockId !== block.id;
          const itemClassName = `${blockClass(block)}${item.kind === "focus-session" ? " calendar-block-session" : ""}${
            isActive ? " active" : ""
          }${editingTimelineBlockId === block.id ? " editing" : ""}${showResize ? " calendar-block-resizable" : ""}${
            isRecurringBlock ? " calendar-block-is-recurring" : ""
          }${conflictItemIds?.has(item.id) ? " calendar-block-conflict" : ""}${
            isImported ? " calendar-block-imported" : ""
          }${isNarrow ? " calendar-block-narrow" : ""}`;

          return (
            <div
              key={item.id}
              id={calendarItemDomId(item.id)}
              className={itemClassName}
              role="group"
              aria-label={`${block.label}, ${formatTime(block.startTimeIso)} - ${formatTime(block.endTimeIso)}`}
              title={isImported ? "Imported from your calendar file" : undefined}
              style={calendarItemStyleResolved(item, calendarBounds, calendarResize, calendarMoveDrag)}
            >
              <div
                className={`calendar-block-main${canMove ? " calendar-block-drag-zone" : ""}`}
                onPointerDown={canMove ? (e) => beginCalendarBlockMove(e, item) : undefined}
                role="presentation"
              >
                <div className="calendar-block-header">
                  <div className="calendar-title-row">
                    <strong className={block.blockType === "break" ? undefined : "calendar-block-time-range"}>
                      {block.blockType === "focus" && (
                        <Apple className="calendar-time-apple" size={14} strokeWidth={2} aria-hidden="true" />
                      )}
                      {(block.blockType === "fixed_event" || block.blockType === "recurring_event") && (
                        <CalendarDays className="calendar-time-apple" size={14} strokeWidth={2} aria-hidden="true" />
                      )}
                      {isImported && (
                        <CalendarArrowDown className="calendar-time-apple" size={14} strokeWidth={2} aria-label="Imported" />
                      )}
                      <span>{formatTime(previewRange.startIso)} - {formatTime(previewRange.endIso)}</span>
                    </strong>
                    {editingTimelineBlockId !== block.id && <span>{block.label}</span>}
                  </div>
                  <div className="calendar-actions">
                    {item.breakBlock && (
                      <div className="calendar-break-segment calendar-break-segment-inline">
                        {!isNarrow && <span>{formatTime(previewRange.endIso)}</span>}
                        <IconActionButton
                          ariaLabel="Play break"
                          title="Play break"
                          stopPointerPropagation
                          disabled={item.breakBlock.status === "completed"}
                          onPress={() => onPlayBlock(item.breakBlock!.id)}
                        >
                          <Coffee size={16} aria-hidden="true" />
                        </IconActionButton>
                      </div>
                    )}
                    {!isNonPomodoroTimelineBlock(block) && (
                      <>
                        <IconActionButton
                          className="calendar-action-play"
                          ariaLabel={`Play ${block.label}`}
                          title="Play"
                          stopPointerPropagation
                          disabled={block.status === "completed"}
                          onPress={() => onPlayBlock(block.id)}
                        >
                          <Play size={16} aria-hidden="true" />
                        </IconActionButton>
                        {block.status === "completed" ? (
                          <IconActionButton
                            ariaLabel={`Undo complete ${block.label}`}
                            title="Undo"
                            stopPointerPropagation
                            onPress={() => onRevertBlock(block.id)}
                          >
                            <RotateCcw size={16} aria-hidden="true" />
                          </IconActionButton>
                        ) : (
                          <IconActionButton
                            ariaLabel={`Complete ${block.label}`}
                            title="Completed"
                            stopPointerPropagation
                            onPress={() => onCompleteBlock(block.id)}
                          >
                            <Check size={16} aria-hidden="true" />
                          </IconActionButton>
                        )}
                      </>
                    )}
                    {block.blockType !== "break" && editingTimelineBlockId !== block.id && (
                      <>
                        {(block.blockType === "focus" || block.blockType === "fixed_event" || block.blockType === "recurring_event") && (
                          <>
                            {!isImported && (
                            <IconActionButton
                              className={`calendar-icon-btn calendar-action-in-list${repeatActive ? " calendar-repeat-on" : ""}`}
                              ariaLabel="Recurring"
                              title="Mark as recurring for future days, or turn off if already recurring"
                              stopPointerPropagation
                              ariaPressed={repeatActive}
                              onPress={() => onCalendarRepeatClick(block)}
                            >
                              <Repeat size={16} aria-hidden="true" />
                            </IconActionButton>
                            )}
                            {showsBackToList(block) && (
                              <IconActionButton
                                className="calendar-icon-btn"
                                ariaLabel="Back to list"
                                title="Back to list"
                                stopPointerPropagation
                                onPress={() => onMoveTaskBackToList(block.sourceTaskId as string)}
                              >
                                <Undo2 size={16} aria-hidden="true" />
                              </IconActionButton>
                            )}
                            <IconActionButton
                              className="calendar-icon-btn calendar-action-in-list"
                              ariaLabel={calendarDeleteActionLabel(block)}
                              title={calendarDeleteActionLabel(block)}
                              stopPointerPropagation
                              onPress={() => onRemoveCalendarBlock(block)}
                            >
                              <Trash2 size={16} aria-hidden="true" />
                            </IconActionButton>
                          </>
                        )}
                        {!isImported && (
                        <IconActionButton
                          className="calendar-icon-btn"
                          ariaLabel={`Edit ${block.label}`}
                          title="Edit"
                          stopPointerPropagation
                          onPress={() => onBeginTimelineEdit(block)}
                        >
                          <Pencil size={16} aria-hidden="true" />
                        </IconActionButton>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {block.blockType !== "break" && editingTimelineBlockId === block.id && (
                  <div
                    className="calendar-edit-row"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <input
                      value={timelineEditDraft.label}
                      onChange={(event) => setTimelineEditDraft((current) => ({ ...current, label: event.target.value }))}
                      aria-label="Timeline label"
                    />
                    <input
                      type="time"
                      value={timelineEditDraft.startTime}
                      onChange={(event) => setTimelineEditDraft((current) => ({ ...current, startTime: event.target.value }))}
                      aria-label="Timeline start time"
                    />
                    {(block.blockType === "fixed_event" || block.blockType === "recurring_event") && (
                      <input
                        type="time"
                        value={timelineEditDraft.endTime}
                        onChange={(event) => setTimelineEditDraft((current) => ({ ...current, endTime: event.target.value }))}
                        aria-label="Timeline end time"
                      />
                    )}
                    <IconActionButton ariaLabel="Save timeline label" onPress={() => onSaveTimelineEdit(block)}>
                      <Check size={16} aria-hidden="true" />
                    </IconActionButton>
                    <IconActionButton ariaLabel="Cancel timeline edit" onPress={onCancelTimelineEdit}>
                      <X size={16} aria-hidden="true" />
                    </IconActionButton>
                  </div>
                )}
              </div>
              {showResize && (
                <div
                  className="calendar-event-resize-handle"
                  onPointerDown={(e) => beginCalendarEventResize(e, block)}
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label={`Resize ${block.label}`}
                />
              )}
            </div>
          );
        })}
        {ghostPomodoros.map((ghost) => (
          <div
            key={ghost.startIso}
            className="calendar-block calendar-block-focus calendar-block-session calendar-block-ghost"
            style={calendarSpanStyle(ghost.startIso, ghost.endIso, calendarBounds)}
            aria-hidden="true"
          >
            <div className="calendar-title-row">
              <strong className="calendar-block-time-range">
                <Apple className="calendar-time-apple" size={14} strokeWidth={2} aria-hidden="true" />
                <span>{formatTime(ghost.startIso)} - {formatTime(addMinutesIso(ghost.startIso, FOCUS_MINUTES))}</span>
              </strong>
              <span>{ghost.label}</span>
            </div>
          </div>
        ))}
        {ghostNote && (
          <p className="calendar-ghost-note" role="status">
            {ghostNote}
          </p>
        )}
      </div>
    </div>
  );
}
