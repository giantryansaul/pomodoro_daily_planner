import type { FixedEvent, PlannerResult, ScheduleBlock, Task, UnscheduledTask } from "./types";

const FOCUS_MINUTES = 25;
const BREAK_MINUTES = 5;
/** One full pomodoro cycle (25 + 5 minutes); exported for recurring-task window math in dayStore. */
export const FOCUS_SESSION_MINUTES = FOCUS_MINUTES + BREAK_MINUTES;

interface Session {
  taskId: string;
  title: string;
  /** True for the first pomodoro session of this task (used for preferred-start hints). */
  isFirstForTask: boolean;
}

/** Optional planner hints (e.g. first focus block should start at a snapped calendar slot). */
export interface GeneratePlanOptions {
  /** ISO timestamps (same calendar day as `dateIso`) for the first focus block of each task id. */
  preferredFirstFocusStartIsoByTaskId?: Record<string, string>;
  /** Time already taken by blocks kept from a previous plan (completed work, the active timer block). */
  occupiedRanges?: Array<{ startTimeIso: string; endTimeIso: string }>;
}

interface Window {
  start: Date;
  end: Date;
}

interface BusyRange {
  startMs: number;
  endMs: number;
}

interface PlannerWindow {
  dayStartTimeHhmm?: string;
  dayEndTimeHhmm?: string;
}

function addMinutes(start: Date, minutes: number): Date {
  return new Date(start.getTime() + minutes * 60_000);
}

function timeValue(iso: string): number {
  return new Date(iso).getTime();
}

function makeIsoAtDate(dateIso: string, timeHHMM: string): string {
  return `${dateIso}T${timeHHMM}:00`;
}

function buildWindows(dateIso: string, busy: BusyRange[], window: PlannerWindow): Window[] {
  const dayStart = new Date(makeIsoAtDate(dateIso, window.dayStartTimeHhmm ?? "07:00"));
  const dayEnd = new Date(makeIsoAtDate(dateIso, window.dayEndTimeHhmm ?? "22:00"));
  const sortedBusy = [...busy].sort((a, b) => a.startMs - b.startMs);
  const windows: Window[] = [];
  let cursor = dayStart;

  for (const range of sortedBusy) {
    const eventStart = new Date(range.startMs);
    const eventEnd = new Date(range.endMs);
    if (eventStart > cursor) {
      windows.push({ start: cursor, end: eventStart });
    }
    if (eventEnd > cursor) {
      cursor = eventEnd;
    }
  }
  if (cursor < dayEnd) {
    windows.push({ start: cursor, end: dayEnd });
  }
  return windows;
}

function expandSessions(tasks: Task[]): Session[] {
  const ordered = [...tasks].sort((a, b) => a.priorityRank - b.priorityRank);
  const sessions: Session[] = [];
  for (const task of ordered) {
    const count = Math.max(1, task.estimatedPomodoros ?? 1);
    for (let i = 0; i < count; i += 1) {
      sessions.push({ taskId: task.id, title: task.title, isFirstForTask: i === 0 });
    }
  }
  return sessions;
}

function windowFits(window: Window, minutes: number): boolean {
  return window.end.getTime() - window.start.getTime() >= minutes * 60_000;
}

function addFixedEventBlocks(fixedEvents: FixedEvent[], dayPlanId: string, blocks: ScheduleBlock[]): void {
  fixedEvents
    .sort((a, b) => timeValue(a.startTimeIso) - timeValue(b.startTimeIso))
    .forEach((event, idx) => {
      blocks.push({
        id: crypto.randomUUID(),
        dayPlanId,
        sourceTaskId: null,
        sourceDailyRecurringId: null,
        sourceEventId: event.id,
        blockType: "fixed_event",
        label: event.title,
        startTimeIso: event.startTimeIso,
        endTimeIso: event.endTimeIso,
        sequenceIndex: idx,
        status: "planned",
      });
    });
}

function addRecurringCalendarEventBlocks(events: FixedEvent[], dayPlanId: string, blocks: ScheduleBlock[]): void {
  events
    .sort((a, b) => timeValue(a.startTimeIso) - timeValue(b.startTimeIso))
    .forEach((event) => {
      blocks.push({
        id: crypto.randomUUID(),
        dayPlanId,
        sourceTaskId: null,
        sourceDailyRecurringId: event.id,
        sourceEventId: null,
        blockType: "recurring_event",
        label: event.title,
        startTimeIso: event.startTimeIso,
        endTimeIso: event.endTimeIso,
        sequenceIndex: blocks.length + 1,
        status: "planned",
      });
    });
}

/** End of the first busy range overlapping [startMs, endMs), or null when the slot is free. */
function firstOverlapEndMs(busy: BusyRange[], startMs: number, endMs: number): number | null {
  const hit = busy.find((range) => range.startMs < endMs && range.endMs > startMs);
  return hit ? hit.endMs : null;
}

/**
 * Full 25+5 pomodoro pairs for each recurring window (remainder shorter than one session is omitted).
 * Sessions that would overlap a busy range (events, earlier recurring sessions) slide past it, so the
 * pomodoro count is kept. Each placed session is appended to `busy`.
 */
function addRecurringFocusBreakSessions(
  recurring: FixedEvent[],
  dayPlanId: string,
  blocks: ScheduleBlock[],
  busy: BusyRange[],
): void {
  recurring
    .sort((a, b) => timeValue(a.startTimeIso) - timeValue(b.startTimeIso))
    .forEach((item) => {
      const dailyRecurringId = item.id;
      const sessionCount = Math.floor(
        (timeValue(item.endTimeIso) - timeValue(item.startTimeIso)) / (FOCUS_SESSION_MINUTES * 60_000),
      );
      let cursor = new Date(item.startTimeIso);
      for (let placed = 0; placed < sessionCount; placed += 1) {
        let overlapEnd = firstOverlapEndMs(busy, cursor.getTime(), addMinutes(cursor, FOCUS_SESSION_MINUTES).getTime());
        while (overlapEnd !== null) {
          cursor = new Date(overlapEnd);
          overlapEnd = firstOverlapEndMs(busy, cursor.getTime(), addMinutes(cursor, FOCUS_SESSION_MINUTES).getTime());
        }
        const focusEnd = addMinutes(cursor, FOCUS_MINUTES);
        const breakEnd = addMinutes(focusEnd, BREAK_MINUTES);
        blocks.push({
          id: crypto.randomUUID(),
          dayPlanId,
          sourceTaskId: null,
          sourceDailyRecurringId: dailyRecurringId,
          sourceEventId: null,
          blockType: "focus",
          label: item.title,
          startTimeIso: cursor.toISOString(),
          endTimeIso: focusEnd.toISOString(),
          sequenceIndex: blocks.length + 1,
          status: "planned",
        });
        blocks.push({
          id: crypto.randomUUID(),
          dayPlanId,
          sourceTaskId: null,
          sourceDailyRecurringId: null,
          sourceEventId: null,
          blockType: "break",
          label: "Break",
          startTimeIso: focusEnd.toISOString(),
          endTimeIso: breakEnd.toISOString(),
          sequenceIndex: blocks.length + 1,
          status: "planned",
        });
        busy.push({ startMs: cursor.getTime(), endMs: breakEnd.getTime() });
        cursor = breakEnd;
      }
    });
}

/** Snap to 30-minute grid (matches UI TIME_OPTIONS). */
function snapTo30MinuteBoundary(date: Date): Date {
  const d = new Date(date.getTime());
  const mins = d.getHours() * 60 + d.getMinutes();
  const snapped = Math.round(mins / 30) * 30;
  d.setHours(Math.floor(snapped / 60), snapped % 60, 0, 0);
  return d;
}

/**
 * If the preferred instant fits entirely inside a free window, place the focus+break pair there
 * and advance that window's start to `breakEnd`.
 */
function tryPlaceAtPreferredStart(
  session: Session,
  freeWindows: Window[],
  dayPlanId: string,
  blocks: ScheduleBlock[],
  preferredStartRaw: Date,
): boolean {
  const preferredStart = snapTo30MinuteBoundary(preferredStartRaw);
  const sessionEnd = addMinutes(preferredStart, FOCUS_SESSION_MINUTES);
  for (const w of freeWindows) {
    if (
      preferredStart.getTime() >= w.start.getTime()
      && sessionEnd.getTime() <= w.end.getTime()
    ) {
      const focusStart = new Date(preferredStart);
      const focusEnd = addMinutes(focusStart, FOCUS_MINUTES);
      blocks.push({
        id: crypto.randomUUID(),
        dayPlanId,
        sourceTaskId: session.taskId,
        sourceDailyRecurringId: null,
        sourceEventId: null,
        blockType: "focus",
        label: session.title,
        startTimeIso: focusStart.toISOString(),
        endTimeIso: focusEnd.toISOString(),
        sequenceIndex: blocks.length + 1,
        status: "planned",
      });
      const breakStart = new Date(focusEnd);
      const breakEnd = addMinutes(breakStart, BREAK_MINUTES);
      blocks.push({
        id: crypto.randomUUID(),
        dayPlanId,
        sourceTaskId: null,
        sourceDailyRecurringId: null,
        sourceEventId: null,
        blockType: "break",
        label: "Break",
        startTimeIso: breakStart.toISOString(),
        endTimeIso: breakEnd.toISOString(),
        sequenceIndex: blocks.length + 1,
        status: "planned",
      });
      w.start = breakEnd;
      return true;
    }
  }
  return false;
}

function scheduleFocusAndBreak(
  session: Session,
  freeWindows: Window[],
  dayPlanId: string,
  blocks: ScheduleBlock[],
  unscheduledTasks: UnscheduledTask[],
  options: GeneratePlanOptions | undefined,
): void {
  if (session.isFirstForTask && options?.preferredFirstFocusStartIsoByTaskId) {
    const prefIso = options.preferredFirstFocusStartIsoByTaskId[session.taskId];
    if (prefIso) {
      const preferredStart = new Date(prefIso);
      if (
        !Number.isNaN(preferredStart.getTime())
        && tryPlaceAtPreferredStart(session, freeWindows, dayPlanId, blocks, preferredStart)
      ) {
        return;
      }
    }
  }

  const availableWindow = freeWindows.find((candidateWindow) => windowFits(candidateWindow, FOCUS_SESSION_MINUTES));
  if (!availableWindow) {
    unscheduledTasks.push({
      taskId: session.taskId,
      title: session.title,
      reason: "insufficient_free_time",
    });
    return;
  }

  const focusStart = new Date(availableWindow.start);
  const focusEnd = addMinutes(focusStart, FOCUS_MINUTES);
  blocks.push({
    id: crypto.randomUUID(),
    dayPlanId,
    sourceTaskId: session.taskId,
    sourceDailyRecurringId: null,
    sourceEventId: null,
    blockType: "focus",
    label: session.title,
    startTimeIso: focusStart.toISOString(),
    endTimeIso: focusEnd.toISOString(),
    sequenceIndex: blocks.length + 1,
    status: "planned",
  });
  const breakStart = new Date(focusEnd);
  const breakEnd = addMinutes(breakStart, BREAK_MINUTES);
  blocks.push({
    id: crypto.randomUUID(),
    dayPlanId,
    sourceTaskId: null,
    sourceDailyRecurringId: null,
    sourceEventId: null,
    blockType: "break",
    label: "Break",
    startTimeIso: breakStart.toISOString(),
    endTimeIso: breakEnd.toISOString(),
    sequenceIndex: blocks.length + 1,
    status: "planned",
  });
  availableWindow.start = breakEnd;
}

function sortAndReindexBlocks(blocks: ScheduleBlock[]): ScheduleBlock[] {
  const blocksSortedByStartTime = blocks.sort((a, b) => timeValue(a.startTimeIso) - timeValue(b.startTimeIso));
  blocksSortedByStartTime.forEach((block, index) => {
    block.sequenceIndex = index;
  });
  return blocksSortedByStartTime;
}

export function generatePlan(
  dateIso: string,
  tasks: Task[],
  fixedEvents: FixedEvent[],
  dayPlanId: string,
  recurringTaskWindows: FixedEvent[] = [],
  recurringCalendarEvents: FixedEvent[] = [],
  window: PlannerWindow = {},
  options?: GeneratePlanOptions,
): PlannerResult {
  const plannedBlocks: ScheduleBlock[] = [];
  const unscheduledTasks: UnscheduledTask[] = [];
  // Events are immovable; recurring task sessions flow around them, then tasks fill what is left.
  const busy: BusyRange[] = [...fixedEvents, ...recurringCalendarEvents, ...(options?.occupiedRanges ?? [])]
    .map((range) => ({ startMs: timeValue(range.startTimeIso), endMs: timeValue(range.endTimeIso) }));
  const taskSessions = expandSessions(tasks);

  addFixedEventBlocks(fixedEvents, dayPlanId, plannedBlocks);
  addRecurringCalendarEventBlocks(recurringCalendarEvents, dayPlanId, plannedBlocks);
  addRecurringFocusBreakSessions(recurringTaskWindows, dayPlanId, plannedBlocks, busy);
  const freeWindows = buildWindows(dateIso, busy, window);

  for (const session of taskSessions) {
    scheduleFocusAndBreak(session, freeWindows, dayPlanId, plannedBlocks, unscheduledTasks, options);
  }

  const orderedBlocks = sortAndReindexBlocks(plannedBlocks);
  return { blocks: orderedBlocks, unscheduledTasks };
}
