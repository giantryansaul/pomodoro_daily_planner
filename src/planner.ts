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
  /** 0-based position of this session among the task's sessions. */
  indexInTask: number;
}

/** Optional planner hints (e.g. first focus block should start at a snapped calendar slot). */
export interface GeneratePlanOptions {
  /** ISO timestamps (same calendar day as `dateIso`) for the first focus block of each task id. */
  preferredFirstFocusStartIsoByTaskId?: Record<string, string>;
  /**
   * Where each task's sessions sat in the previous plan, in order. A re-plan puts them back there
   * (or the next free slot after) instead of re-packing the task into the earliest gap.
   */
  preferredFocusStartsIsoByTaskId?: Record<string, string[]>;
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
      sessions.push({ taskId: task.id, title: task.title, isFirstForTask: i === 0, indexInTask: i });
    }
  }
  return sessions;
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

function pushFocusAndBreak(session: Session, focusStart: Date, dayPlanId: string, blocks: ScheduleBlock[]): Date {
  const focusEnd = addMinutes(focusStart, FOCUS_MINUTES);
  const breakEnd = addMinutes(focusEnd, BREAK_MINUTES);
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
  return breakEnd;
}

/**
 * Places a focus+break pair at the first free instant at or after `earliestMs`, carving it out of its
 * window so the free time on either side stays usable. Returns the session end, or null when nothing fits.
 */
function placeAtOrAfter(
  session: Session,
  freeWindows: Window[],
  dayPlanId: string,
  blocks: ScheduleBlock[],
  earliestMs: number,
): Date | null {
  const sessionMs = FOCUS_SESSION_MINUTES * 60_000;
  for (let i = 0; i < freeWindows.length; i += 1) {
    const w = freeWindows[i]!;
    const startMs = Math.max(w.start.getTime(), earliestMs);
    if (startMs + sessionMs > w.end.getTime()) continue;
    const start = new Date(startMs);
    const end = pushFocusAndBreak(session, start, dayPlanId, blocks);
    const pieces: Window[] = [];
    if (startMs > w.start.getTime()) pieces.push({ start: w.start, end: start });
    if (end.getTime() < w.end.getTime()) pieces.push({ start: end, end: w.end });
    freeWindows.splice(i, 1, ...pieces);
    return end;
  }
  return null;
}

/** Where this session would like to start, or null to take the earliest free slot. */
function preferredStartMs(
  session: Session,
  options: GeneratePlanOptions | undefined,
  previousEndByTaskId: Map<string, Date>,
): number | null {
  const firstHint = session.isFirstForTask ? options?.preferredFirstFocusStartIsoByTaskId?.[session.taskId] : undefined;
  if (firstHint) {
    const hinted = new Date(firstHint);
    if (!Number.isNaN(hinted.getTime())) return snapTo30MinuteBoundary(hinted).getTime();
  }
  const kept = options?.preferredFocusStartsIsoByTaskId?.[session.taskId]?.[session.indexInTask];
  if (kept) {
    const keptMs = new Date(kept).getTime();
    if (!Number.isNaN(keptMs)) return keptMs;
  }
  // Later sessions of a pinned task follow on from the one before rather than jumping to the morning.
  return previousEndByTaskId.get(session.taskId)?.getTime() ?? null;
}

function hasPreferredStart(session: Session, options: GeneratePlanOptions | undefined): boolean {
  return Boolean(
    options?.preferredFirstFocusStartIsoByTaskId?.[session.taskId]
    || options?.preferredFocusStartsIsoByTaskId?.[session.taskId]?.length,
  );
}

function scheduleFocusAndBreak(
  session: Session,
  freeWindows: Window[],
  dayPlanId: string,
  blocks: ScheduleBlock[],
  unscheduledTasks: UnscheduledTask[],
  options: GeneratePlanOptions | undefined,
  previousEndByTaskId: Map<string, Date>,
): void {
  const preferred = preferredStartMs(session, options, previousEndByTaskId);
  const end =
    (preferred !== null ? placeAtOrAfter(session, freeWindows, dayPlanId, blocks, preferred) : null)
    ?? placeAtOrAfter(session, freeWindows, dayPlanId, blocks, Number.NEGATIVE_INFINITY);
  if (!end) {
    unscheduledTasks.push({
      taskId: session.taskId,
      title: session.title,
      reason: "insufficient_free_time",
    });
    return;
  }
  previousEndByTaskId.set(session.taskId, end);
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

  // Pinned sessions claim their slots before first-fit sessions can take them.
  const previousEndByTaskId = new Map<string, Date>();
  const pinned = taskSessions.filter((session) => hasPreferredStart(session, options));
  const unpinned = taskSessions.filter((session) => !hasPreferredStart(session, options));
  for (const session of [...pinned, ...unpinned]) {
    scheduleFocusAndBreak(session, freeWindows, dayPlanId, plannedBlocks, unscheduledTasks, options, previousEndByTaskId);
  }

  const orderedBlocks = sortAndReindexBlocks(plannedBlocks);
  return { blocks: orderedBlocks, unscheduledTasks };
}
