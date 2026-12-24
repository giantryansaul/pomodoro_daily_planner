import { mergeImportedEvents } from "./calendarImport/mergeImported";
import type { ImportInput } from "./calendarImport/types";
import { addDaysIso, localDateIso } from "./planner/constants";
import { FOCUS_SESSION_MINUTES, busyRangesFromTimeline, focusAndBreakBlocks, placePomodoros } from "./planner/placement";
import { StorageKeys, readJson, writeJson } from "./storage/local";
import type {
  DailyRecurringItem,
  DayBoundaryDefaults,
  EventInput,
  FixedEvent,
  RecurringTemplate,
  RecurringTemplateInput,
  RecurringTemplateKind,
  RecurringUpdate,
  ScheduleBlock,
  Task,
  TaskInput,
  TimerSession,
} from "./types";

interface DayBundle {
  id: string;
  dateIso: string;
  tasks: Task[];
  fixedEvents: FixedEvent[];
  dailyRecurring: DailyRecurringItem[];
  timeline: ScheduleBlock[];
  timerSession: TimerSession;
  /** `externalId`s of imported events the user deleted from this day; absent means none. */
  dismissedImportIds?: string[];
  createdAt: string;
  updatedAt: string;
}

interface CalendarImportRecord {
  calendarPicks: Record<string, boolean>; // calendar key -> ticked
  includeFree: boolean;
  ownerEmail: string | null;
  lastImportedAt: string | null; // ISO
  /** Future dateIso -> pieces, applied when that day is first opened. Past dates are pruned on every read/write. */
  pending: Record<string, ImportInput[]>;
}

const DEFAULT_DAY_START_TIME = "07:00";
const DEFAULT_DAY_END_TIME = "19:00";
const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 24 * 60 * 60 * 1000;
/** An import covers today plus this many following days. */
const IMPORT_LATER_DAYS = 6;

const DEFAULT_RECURRING_TEMPLATES: ReadonlyArray<{
  title: string;
  start: string;
  end: string;
  kind: RecurringTemplateKind;
  estimatedPomodoros: number | null;
}> = [
  { title: "Inbox zero", start: "07:00", end: "07:30", kind: "task", estimatedPomodoros: 1 },
  { title: "Read technical post", start: "07:30", end: "08:00", kind: "task", estimatedPomodoros: 1 },
  { title: "Exercise", start: "12:00", end: "12:30", kind: "task", estimatedPomodoros: 1 },
  { title: "Lunch", start: "12:30", end: "13:00", kind: "calendar_event", estimatedPomodoros: null },
];

function nowIso(): string {
  return new Date().toISOString();
}

function newId(): string {
  return crypto.randomUUID();
}

function hhmmToMinutes(hhmm: string): number {
  const [hoursText, minutesText] = hhmm.split(":");
  const hours = Number(hoursText);
  const minutes = Number(minutesText);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return 0;
  return hours * 60 + minutes;
}

function addMinutesToHhmm(hhmm: string, add: number): string {
  const total = hhmmToMinutes(hhmm) + add;
  const wrapped = ((total % 1440) + 1440) % 1440;
  const hours = Math.floor(wrapped / 60);
  const minutes = wrapped % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function clampRecurringPomodoros(n: number): number {
  return Math.min(5, Math.max(1, Math.round(n)));
}

function derivePomodorosFromStartEnd(start: string, end: string): number {
  const a = hhmmToMinutes(start);
  const b = hhmmToMinutes(end);
  const span = b > a ? b - a : b + 1440 - a;
  if (span <= 0) return 1;
  const derived = Math.floor(span / FOCUS_SESSION_MINUTES);
  return derived >= 1 ? clampRecurringPomodoros(derived) : 1;
}

function normalizeRecurringTemplate(template: RecurringTemplate): RecurringTemplate {
  const kind: RecurringTemplateKind = template.kind === "calendar_event" ? "calendar_event" : "task";
  if (kind === "calendar_event") {
    return { ...template, kind, estimatedPomodoros: null };
  }
  const pomos =
    template.estimatedPomodoros != null && template.estimatedPomodoros >= 1
      ? clampRecurringPomodoros(template.estimatedPomodoros)
      : template.startTimeHhmm && template.endTimeHhmm && HHMM_PATTERN.test(template.startTimeHhmm) && HHMM_PATTERN.test(template.endTimeHhmm)
        ? derivePomodorosFromStartEnd(template.startTimeHhmm, template.endTimeHhmm)
        : 1;
  const derivedEnd =
    template.startTimeHhmm
      ? addMinutesToHhmm(template.startTimeHhmm, pomos * FOCUS_SESSION_MINUTES)
      : template.endTimeHhmm;
  return {
    ...template,
    kind,
    estimatedPomodoros: pomos,
    endTimeHhmm: derivedEnd ?? template.endTimeHhmm,
  };
}

function readDayBoundaryDefaults(): DayBoundaryDefaults {
  const stored = readJson<DayBoundaryDefaults>(StorageKeys.dayBoundaryDefaults);
  if (stored && typeof stored.dayStartTimeHhmm === "string" && typeof stored.dayEndTimeHhmm === "string") {
    return stored;
  }
  const seeded: DayBoundaryDefaults = {
    dayStartTimeHhmm: DEFAULT_DAY_START_TIME,
    dayEndTimeHhmm: DEFAULT_DAY_END_TIME,
  };
  writeJson(StorageKeys.dayBoundaryDefaults, seeded);
  return seeded;
}

function readRecurringTemplates(): RecurringTemplate[] {
  const stored = readJson<RecurringTemplate[]>(StorageKeys.recurringTemplates);
  if (Array.isArray(stored)) {
    return stored.map((template) =>
      normalizeRecurringTemplate({
        ...template,
        kind: template.kind === "calendar_event" ? "calendar_event" : "task",
      }),
    );
  }
  const seeded: RecurringTemplate[] = DEFAULT_RECURRING_TEMPLATES.map((template, index) => ({
    id: newId(),
    title: template.title,
    startTimeHhmm: template.start,
    endTimeHhmm: template.end,
    estimatedPomodoros: template.estimatedPomodoros,
    sortOrder: index,
    isActive: true,
    kind: template.kind,
  })).map((template) => normalizeRecurringTemplate(template));
  writeJson(StorageKeys.recurringTemplates, seeded);
  return seeded;
}

function writeRecurringTemplates(templates: RecurringTemplate[]): void {
  writeJson(StorageKeys.recurringTemplates, templates);
}

function emptyTimerSession(dayPlanId: string): TimerSession {
  return {
    id: newId(),
    dayPlanId,
    activeBlockId: null,
    state: "idle",
    startedAt: null,
    pausedAt: null,
    elapsedSeconds: 0,
  };
}

function materializeRecurringForDay(dayPlanId: string, existing: DailyRecurringItem[]): DailyRecurringItem[] {
  const templates = readRecurringTemplates().filter((template) => template.isActive);
  const byTemplateId = new Map(existing.map((item) => [item.recurringTemplateId, item]));
  return templates
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((template) => {
      const kind: RecurringTemplateKind = template.kind === "calendar_event" ? "calendar_event" : "task";
      const pomos = kind === "task" ? clampRecurringPomodoros(template.estimatedPomodoros ?? 1) : null;
      const endSnap =
        kind === "calendar_event"
          ? template.endTimeHhmm
          : template.startTimeHhmm
            ? addMinutesToHhmm(template.startTimeHhmm, (pomos ?? 1) * FOCUS_SESSION_MINUTES)
            : template.endTimeHhmm;
      const prior = byTemplateId.get(template.id);
      if (prior) {
        return {
          ...prior,
          titleSnapshot: template.title,
          startTimeSnapshotHhmm: template.startTimeHhmm,
          endTimeSnapshotHhmm: endSnap,
          estimatedPomodoros: pomos,
          sortOrder: template.sortOrder,
          kind,
        };
      }
      return {
        id: newId(),
        dayPlanId,
        recurringTemplateId: template.id,
        titleSnapshot: template.title,
        startTimeSnapshotHhmm: template.startTimeHhmm,
        endTimeSnapshotHhmm: endSnap,
        estimatedPomodoros: pomos,
        sortOrder: template.sortOrder,
        isCompleted: false,
        kind,
      };
    });
}

function readDayBundleRaw(dateIso: string): DayBundle | null {
  return readJson<DayBundle>(StorageKeys.day(dateIso));
}

function migrateTimelineBlocks(blocks: ScheduleBlock[]): ScheduleBlock[] {
  return blocks.map((block) => ({
    ...block,
    sourceDailyRecurringId: block.sourceDailyRecurringId ?? null,
  }));
}

function hhmmFromIsoLocal(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** True when both are valid HH:MM and represent different clock times (allows cross-midnight ranges). */
function calendarRangeHhmmValid(startHhmm: string, endHhmm: string): boolean {
  if (!HHMM_PATTERN.test(startHhmm) || !HHMM_PATTERN.test(endHhmm)) return false;
  return hhmmToMinutes(startHhmm) !== hhmmToMinutes(endHhmm);
}

function migrateDailyRecurringRows(items: DailyRecurringItem[]): DailyRecurringItem[] {
  const templates = readRecurringTemplates();
  const byTemplateId = new Map(templates.map((t) => [t.id, t]));
  return items.map((item) => {
    const t = byTemplateId.get(item.recurringTemplateId);
    const kind: RecurringTemplateKind =
      t?.kind === "calendar_event" || item.kind === "calendar_event" ? "calendar_event" : "task";
    if (kind === "calendar_event") {
      return {
        ...item,
        kind,
        estimatedPomodoros: null,
      };
    }
    const pomos =
      item.estimatedPomodoros != null && item.estimatedPomodoros >= 1
        ? clampRecurringPomodoros(item.estimatedPomodoros)
        : t?.estimatedPomodoros != null && t.estimatedPomodoros >= 1
          ? clampRecurringPomodoros(t.estimatedPomodoros)
          : item.startTimeSnapshotHhmm && item.endTimeSnapshotHhmm
            ? derivePomodorosFromStartEnd(item.startTimeSnapshotHhmm, item.endTimeSnapshotHhmm)
            : 1;
    const endSnap =
      item.startTimeSnapshotHhmm
        ? addMinutesToHhmm(item.startTimeSnapshotHhmm, pomos * FOCUS_SESSION_MINUTES)
        : item.endTimeSnapshotHhmm;
    return {
      ...item,
      kind,
      estimatedPomodoros: pomos,
      endTimeSnapshotHhmm: endSnap ?? item.endTimeSnapshotHhmm,
    };
  });
}

function writeDayBundle(bundle: DayBundle): void {
  bundle.updatedAt = nowIso();
  writeJson(StorageKeys.day(bundle.dateIso), bundle);
}

function loadOrCreateDayBundle(dateIso: string): DayBundle {
  const stored = readDayBundleRaw(dateIso);
  if (stored) {
    stored.timeline = migrateTimelineBlocks(stored.timeline);
    if (!Array.isArray(stored.dailyRecurring) || stored.dailyRecurring.length === 0) {
      stored.dailyRecurring = materializeRecurringForDay(stored.id, stored.dailyRecurring ?? []);
      writeDayBundle(stored);
    } else {
      const nextRecurring = migrateDailyRecurringRows(stored.dailyRecurring);
      if (JSON.stringify(nextRecurring) !== JSON.stringify(stored.dailyRecurring)) {
        stored.dailyRecurring = nextRecurring;
        writeDayBundle(stored);
      }
    }
    return stored;
  }
  const id = newId();
  const created: DayBundle = {
    id,
    dateIso,
    tasks: [],
    fixedEvents: [],
    dailyRecurring: materializeRecurringForDay(id, []),
    timeline: [],
    timerSession: emptyTimerSession(id),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  writeJson(StorageKeys.day(dateIso), created);
  return created;
}

function eventKey(event: EventInput): string {
  return `${event.title.trim()}|${event.startTimeIso}|${event.endTimeIso}`;
}

function localMsOnDay(dateIso: string, hhmm: string): number {
  return new Date(`${dateIso}T${hhmm}:00`).getTime();
}

function isPomodoroBlock(block: ScheduleBlock): boolean {
  return block.blockType === "focus" || block.blockType === "break";
}

function startsAtEndOf(next: ScheduleBlock, previous: ScheduleBlock): boolean {
  return new Date(next.startTimeIso).getTime() === new Date(previous.endTimeIso).getTime();
}

function sameSource(a: ScheduleBlock, b: ScheduleBlock): boolean {
  return a.sourceTaskId === b.sourceTaskId && a.sourceDailyRecurringId === b.sourceDailyRecurringId;
}

/** Breaks saved before breaks carried a source take the source of the focus block they follow. */
function adoptLegacyBreaks(timeline: ScheduleBlock[]): ScheduleBlock[] {
  const focusBlocks = timeline.filter((block) => block.blockType === "focus");
  return timeline.map((block) => {
    if (block.blockType !== "break" || block.sourceTaskId || block.sourceDailyRecurringId) return block;
    const focus = focusBlocks.find((candidate) => startsAtEndOf(block, candidate));
    if (!focus) return block;
    return { ...block, sourceTaskId: focus.sourceTaskId, sourceDailyRecurringId: focus.sourceDailyRecurringId };
  });
}

/**
 * Drops planned pomodoro blocks whose task or recurring item is gone, and planned breaks left without their
 * focus block. Completed work always stays: only an explicit delete (task, template, reset) takes it off.
 */
function dropOrphanPomodoroBlocks(bundle: DayBundle, timeline: ScheduleBlock[]): ScheduleBlock[] {
  const taskIds = new Set(bundle.tasks.map((task) => task.id));
  const recurringIds = new Set(bundle.dailyRecurring.map((item) => item.id));
  const sourced = timeline.filter(
    (block) =>
      !isPomodoroBlock(block)
      || block.status === "completed"
      || ((!block.sourceTaskId || taskIds.has(block.sourceTaskId))
        && (!block.sourceDailyRecurringId || recurringIds.has(block.sourceDailyRecurringId))),
  );
  const focusBlocks = sourced.filter((block) => block.blockType === "focus");
  return sourced.filter(
    (block) =>
      block.blockType !== "break"
      || block.status !== "planned"
      || focusBlocks.some((focus) => sameSource(focus, block) && startsAtEndOf(block, focus)),
  );
}

function eventBlock(
  bundle: DayBundle,
  source: { sourceEventId: string | null; sourceDailyRecurringId: string | null },
  blockType: "fixed_event" | "recurring_event",
  label: string,
  startTimeIso: string,
  endTimeIso: string,
): ScheduleBlock {
  return {
    id: newId(),
    dayPlanId: bundle.id,
    sourceTaskId: null,
    sourceDailyRecurringId: source.sourceDailyRecurringId,
    sourceEventId: source.sourceEventId,
    blockType,
    label,
    startTimeIso,
    endTimeIso,
    sequenceIndex: 0,
    status: "planned",
  };
}

/** Gives each fixed event exactly one block that follows its title and times, keeping the block's status. */
function syncFixedEventBlocks(bundle: DayBundle, timeline: ScheduleBlock[]): ScheduleBlock[] {
  const eventsById = new Map(bundle.fixedEvents.map((event) => [event.id, event]));
  const seen = new Set<string>();
  const kept = timeline.flatMap((block) => {
    if (block.blockType !== "fixed_event") return [block];
    const event = block.sourceEventId ? eventsById.get(block.sourceEventId) : undefined;
    if (!event || seen.has(event.id)) return [];
    seen.add(event.id);
    return [{ ...block, label: event.title, startTimeIso: event.startTimeIso, endTimeIso: event.endTimeIso }];
  });
  const missing = bundle.fixedEvents
    .filter((event) => !seen.has(event.id))
    .map((event) =>
      eventBlock(bundle, { sourceEventId: event.id, sourceDailyRecurringId: null }, "fixed_event", event.title, event.startTimeIso, event.endTimeIso),
    );
  return [...kept, ...missing];
}

/** Today's range of a recurring calendar event; an end at or before the start runs past midnight. */
function recurringEventRange(dateIso: string, item: DailyRecurringItem): { startMs: number; endMs: number } | null {
  if (!item.startTimeSnapshotHhmm || !item.endTimeSnapshotHhmm) return null;
  const startMs = localMsOnDay(dateIso, item.startTimeSnapshotHhmm);
  const endMs = localMsOnDay(dateIso, item.endTimeSnapshotHhmm);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return null;
  return { startMs, endMs: endMs <= startMs ? endMs + DAY_MS : endMs };
}

/** Gives each timed recurring calendar event one block; an existing block is left as it is. */
function syncRecurringEventBlocks(bundle: DayBundle, timeline: ScheduleBlock[]): ScheduleBlock[] {
  const timedItems = new Map(
    bundle.dailyRecurring
      .filter((item) => item.kind === "calendar_event" && recurringEventRange(bundle.dateIso, item))
      .map((item) => [item.id, item]),
  );
  const seen = new Set<string>();
  const kept = timeline.filter((block) => {
    if (block.blockType !== "recurring_event") return true;
    const itemId = block.sourceDailyRecurringId;
    if (!itemId || !timedItems.has(itemId) || seen.has(itemId)) return false;
    seen.add(itemId);
    return true;
  });
  const missing = [...timedItems.values()]
    .filter((item) => !seen.has(item.id) && !item.isCompleted)
    .map((item) => {
      const range = recurringEventRange(bundle.dateIso, item)!;
      return eventBlock(
        bundle,
        { sourceEventId: null, sourceDailyRecurringId: item.id },
        "recurring_event",
        item.titleSnapshot,
        new Date(range.startMs).toISOString(),
        new Date(range.endMs).toISOString(),
      );
    });
  return [...kept, ...missing];
}

/** Removes the latest `count` planned pomodoros of one source, each with its break. Returns the new timeline. */
function removeLatestPlannedPomodoros(
  timeline: ScheduleBlock[],
  source: Pick<ScheduleBlock, "sourceTaskId" | "sourceDailyRecurringId">,
  count: number,
): ScheduleBlock[] {
  if (count <= 0) return timeline;
  const doomedFocus = timeline
    .filter((block) => block.blockType === "focus" && block.status === "planned" && sameSource(block, source as ScheduleBlock))
    .sort((a, b) => new Date(b.startTimeIso).getTime() - new Date(a.startTimeIso).getTime())
    .slice(0, count);
  const doomedIds = new Set(doomedFocus.map((block) => block.id));
  for (const focus of doomedFocus) {
    const brk = timeline.find(
      (block) => block.blockType === "break" && sameSource(block, focus) && startsAtEndOf(block, focus),
    );
    if (brk) doomedIds.add(brk.id);
  }
  return timeline.filter((block) => !doomedIds.has(block.id));
}

/**
 * Lays out each recurring task that has none of its blocks on the timeline yet, at its set time,
 * sliding past anything already there. A task that is already laid out stays where it is; only its
 * pomodoro count follows the estimate: missing ones go straight after its last block and the latest
 * planned ones are removed when there are too many.
 */
function layOutRecurringTasks(bundle: DayBundle, timeline: ScheduleBlock[]): ScheduleBlock[] {
  const items = bundle.dailyRecurring
    .filter((item) => item.kind !== "calendar_event" && item.startTimeSnapshotHhmm && !item.isCompleted)
    .sort((a, b) => a.startTimeSnapshotHhmm!.localeCompare(b.startTimeSnapshotHhmm!) || a.sortOrder - b.sortOrder);
  let next = timeline;
  for (const item of items) {
    const estimate = clampRecurringPomodoros(item.estimatedPomodoros ?? 1);
    const own = next.filter((block) => block.sourceDailyRecurringId === item.id);
    const have = own.filter((block) => block.blockType === "focus").length;
    if (have > estimate) {
      next = removeLatestPlannedPomodoros(next, { sourceTaskId: null, sourceDailyRecurringId: item.id }, have - estimate);
      continue;
    }
    if (have === estimate && own.length > 0) continue;
    const startMs = own.length > 0
      ? Math.max(...own.map((block) => new Date(block.endTimeIso).getTime()))
      : localMsOnDay(bundle.dateIso, item.startTimeSnapshotHhmm!);
    if (Number.isNaN(startMs)) continue;
    const { placed } = placePomodoros({
      startMs,
      count: estimate - have,
      busy: busyRangesFromTimeline(next),
      dayEndMs: Number.POSITIVE_INFINITY,
    });
    next = [
      ...next,
      ...focusAndBreakBlocks(placed, {
        dayPlanId: bundle.id,
        label: item.titleSnapshot,
        sourceTaskId: null,
        sourceDailyRecurringId: item.id,
      }),
    ];
  }
  return next;
}

/**
 * Reconciles the timeline with the day's events and recurring items. It never moves a task's pomodoros:
 * those change only through placing, unplacing, moving or deleting them.
 */
function syncTimeline(bundle: DayBundle): void {
  let timeline = adoptLegacyBreaks(bundle.timeline);
  timeline = dropOrphanPomodoroBlocks(bundle, timeline);
  timeline = syncFixedEventBlocks(bundle, timeline);
  timeline = syncRecurringEventBlocks(bundle, timeline);
  timeline = layOutRecurringTasks(bundle, timeline);
  const keptIds = new Set(timeline.map((block) => block.id));
  clearTimerIfActiveBlockInSet(
    bundle,
    new Set(bundle.timeline.filter((block) => !keptIds.has(block.id)).map((block) => block.id)),
  );
  bundle.timeline = timeline;
}

function syncAndSave(bundle: DayBundle): void {
  syncTimeline(bundle);
  writeDayBundle(bundle);
}

function addTaskToBundle(bundle: DayBundle, input: TaskInput): string | null {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) return null;
  const taskId = newId();
  const maxRank = bundle.tasks.reduce((current, task) => Math.max(current, task.priorityRank), 0);
  bundle.tasks = [
    ...bundle.tasks,
    {
      id: taskId,
      dayPlanId: bundle.id,
      title,
      notes: input.notes ?? null,
      priorityRank: maxRank + 1,
      estimatedPomodoros: input.estimatedPomodoros ?? null,
      status: "pending",
    },
  ];
  return taskId;
}

type PlaceTaskResult = { ok: boolean; placedCount: number; unplacedCount: number };

/** Places the task's pomodoros that are not on the calendar yet, from `startMs`, with the spill rule. */
function placeTaskInBundle(bundle: DayBundle, taskId: string, startMs: number, dayEndTimeHhmm: string): PlaceTaskResult {
  const refused: PlaceTaskResult = { ok: false, placedCount: 0, unplacedCount: 0 };
  const task = bundle.tasks.find((entry) => entry.id === taskId);
  if (!task || task.status === "completed" || Number.isNaN(startMs) || !HHMM_PATTERN.test(dayEndTimeHhmm)) {
    return refused;
  }
  const onCalendar = bundle.timeline.filter((block) => block.sourceTaskId === taskId && block.blockType === "focus").length;
  const { placed, unplacedCount } = placePomodoros({
    startMs,
    count: Math.max(0, Math.max(1, task.estimatedPomodoros ?? 1) - onCalendar),
    busy: busyRangesFromTimeline(bundle.timeline),
    dayEndMs: localMsOnDay(bundle.dateIso, dayEndTimeHhmm),
  });
  bundle.timeline = [
    ...bundle.timeline,
    ...focusAndBreakBlocks(placed, {
      dayPlanId: bundle.id,
      label: task.title,
      sourceTaskId: task.id,
      sourceDailyRecurringId: null,
    }),
  ];
  return { ok: true, placedCount: placed.length, unplacedCount };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Drops pending days before the current local date; they can never be opened as "today" again. */
function prunePastPending(pending: Record<string, ImportInput[]>): Record<string, ImportInput[]> {
  const todayIso = localDateIso(new Date());
  return Object.fromEntries(
    Object.entries(pending).filter(([dateIso, pieces]) => dateIso >= todayIso && Array.isArray(pieces)),
  );
}

function readCalendarImportRecord(): CalendarImportRecord {
  const stored = readJson<Partial<CalendarImportRecord>>(StorageKeys.calendarImport);
  return {
    calendarPicks: isPlainObject(stored?.calendarPicks) ? (stored.calendarPicks as Record<string, boolean>) : {},
    includeFree: typeof stored?.includeFree === "boolean" ? stored.includeFree : true,
    ownerEmail: typeof stored?.ownerEmail === "string" ? stored.ownerEmail : null,
    lastImportedAt: typeof stored?.lastImportedAt === "string" ? stored.lastImportedAt : null,
    pending: prunePastPending(isPlainObject(stored?.pending) ? (stored.pending as Record<string, ImportInput[]>) : {}),
  };
}

function writeCalendarImportRecord(record: CalendarImportRecord): void {
  writeJson(StorageKeys.calendarImport, { ...record, pending: prunePastPending(record.pending) });
}

function isImportedEvent(event: FixedEvent): boolean {
  return event.source === "import";
}

/**
 * Merges one day's imported pieces into its bundle (without saving) and drops the timeline blocks of
 * imported events that are no longer in a replaced calendar.
 */
function mergeImportedIntoBundle(bundle: DayBundle, pieces: ImportInput[], replacedCalendarKeys: ReadonlySet<string>): void {
  const { events, removedIds } = mergeImportedEvents({
    existing: bundle.fixedEvents,
    incoming: pieces,
    replacedCalendarKeys,
    dismissedExternalIds: new Set(bundle.dismissedImportIds ?? []),
    dayPlanId: bundle.id,
    newId,
  });
  bundle.fixedEvents = events;
  for (const eventId of removedIds) {
    stripTimelineBlocksForEvent(bundle, eventId);
  }
}

function parseRecurringTemplateInput(input: RecurringTemplateInput | undefined): RecurringTemplateInput | null {
  const title = typeof input?.title === "string" ? input.title.trim() : "";
  const startTimeHhmm = typeof input?.startTimeHhmm === "string" ? input.startTimeHhmm : null;
  const endTimeHhmm = typeof input?.endTimeHhmm === "string" ? input.endTimeHhmm : null;
  const kind: RecurringTemplateKind = input?.kind === "calendar_event" ? "calendar_event" : "task";
  if (!title) return null;

  if (kind === "calendar_event") {
    if (!startTimeHhmm || !endTimeHhmm || !calendarRangeHhmmValid(startTimeHhmm, endTimeHhmm)) {
      return null;
    }
    return { title, startTimeHhmm, endTimeHhmm, kind };
  }

  const rawPomos = input?.estimatedPomodoros;
  const estimatedPomodoros =
    typeof rawPomos === "number" && Number.isFinite(rawPomos) ? clampRecurringPomodoros(rawPomos) : null;
  if (!startTimeHhmm || !HHMM_PATTERN.test(startTimeHhmm) || estimatedPomodoros == null) {
    return null;
  }
  const derivedEnd = addMinutesToHhmm(startTimeHhmm, estimatedPomodoros * FOCUS_SESSION_MINUTES);
  return { title, startTimeHhmm, endTimeHhmm: derivedEnd, kind, estimatedPomodoros };
}

function clearTimerIfActiveBlockInSet(bundle: DayBundle, blockIds: Set<string>): void {
  if (bundle.timerSession.activeBlockId && blockIds.has(bundle.timerSession.activeBlockId)) {
    bundle.timerSession = {
      ...bundle.timerSession,
      activeBlockId: null,
      state: "idle",
      elapsedSeconds: 0,
      startedAt: null,
      pausedAt: null,
    };
  }
}

function stripTimelineBlocksForTask(bundle: DayBundle, taskId: string): void {
  const ids = new Set(bundle.timeline.filter((b) => b.sourceTaskId === taskId).map((b) => b.id));
  clearTimerIfActiveBlockInSet(bundle, ids);
  bundle.timeline = bundle.timeline.filter((b) => b.sourceTaskId !== taskId);
}

/** Removes every block of a daily recurring item (pomodoros and its calendar event), completed ones included. */
function stripTimelineBlocksForRecurring(bundle: DayBundle, recurringId: string): void {
  const ids = new Set(bundle.timeline.filter((b) => b.sourceDailyRecurringId === recurringId).map((b) => b.id));
  clearTimerIfActiveBlockInSet(bundle, ids);
  bundle.timeline = bundle.timeline.filter((b) => !ids.has(b.id));
}

/** Removes a recurring task's planned pomodoros and breaks so it is laid out again; completed ones stay. */
function stripPlannedPomodorosForRecurring(bundle: DayBundle, recurringId: string): void {
  const ids = new Set(
    bundle.timeline
      .filter((b) => b.sourceDailyRecurringId === recurringId && isPomodoroBlock(b) && b.status === "planned")
      .map((b) => b.id),
  );
  clearTimerIfActiveBlockInSet(bundle, ids);
  bundle.timeline = bundle.timeline.filter((b) => !ids.has(b.id));
}

function stripTimelineBlocksForEvent(bundle: DayBundle, eventId: string): void {
  const ids = new Set(bundle.timeline.filter((b) => b.sourceEventId === eventId).map((b) => b.id));
  clearTimerIfActiveBlockInSet(bundle, ids);
  bundle.timeline = bundle.timeline.filter((b) => b.sourceEventId !== eventId);
}

function applyRecurringUpdates(bundle: DayBundle, updates: RecurringUpdate[]): void {
  const validUpdates = updates.filter(
    (update) => typeof update.id === "string" && typeof update.isCompleted === "boolean",
  );
  if (validUpdates.length === 0) return;

  const hasTimedFields = validUpdates.some(
    (update) =>
      typeof update.titleSnapshot === "string"
      || typeof update.startTimeHhmm === "string"
      || typeof update.endTimeHhmm === "string"
      || typeof update.estimatedPomodoros === "number",
  );

  const updatesById = new Map(validUpdates.map((update) => [update.id, update]));

  if (hasTimedFields) {
    const templates = readRecurringTemplates();
    let templatesChanged = false;

    bundle.dailyRecurring = bundle.dailyRecurring.map((item) => {
      const update = updatesById.get(item.id);
      if (!update) return item;

      if (
        item.kind === "task"
        && typeof update.startTimeHhmm === "string"
        && update.startTimeHhmm !== item.startTimeSnapshotHhmm
      ) {
        stripPlannedPomodorosForRecurring(bundle, item.id);
      }

      const nextTitleSnapshot = update.titleSnapshot ?? item.titleSnapshot;
      const nextStartTime = update.startTimeHhmm ?? item.startTimeSnapshotHhmm;
      const nextPomosTask =
        item.kind === "task"
          ? (typeof update.estimatedPomodoros === "number"
            ? clampRecurringPomodoros(update.estimatedPomodoros)
            : clampRecurringPomodoros(item.estimatedPomodoros ?? 1))
          : null;
      const nextEndTime =
        item.kind === "calendar_event"
          ? (update.endTimeHhmm ?? item.endTimeSnapshotHhmm)
          : nextStartTime
            ? addMinutesToHhmm(nextStartTime, (nextPomosTask ?? 1) * FOCUS_SESSION_MINUTES)
            : item.endTimeSnapshotHhmm;

      const templateIndex = templates.findIndex((template) => template.id === item.recurringTemplateId);
      if (templateIndex !== -1) {
        if (item.kind === "calendar_event") {
          templates[templateIndex] = {
            ...templates[templateIndex],
            title: nextTitleSnapshot,
            startTimeHhmm: nextStartTime,
            endTimeHhmm: nextEndTime,
            estimatedPomodoros: null,
          };
        } else {
          templates[templateIndex] = {
            ...templates[templateIndex],
            title: nextTitleSnapshot,
            startTimeHhmm: nextStartTime,
            endTimeHhmm: nextEndTime,
            estimatedPomodoros: nextPomosTask ?? 1,
          };
        }
        templatesChanged = true;
      }

      return {
        ...item,
        titleSnapshot: nextTitleSnapshot,
        startTimeSnapshotHhmm: nextStartTime,
        endTimeSnapshotHhmm: nextEndTime,
        estimatedPomodoros: item.kind === "task" ? (nextPomosTask ?? 1) : null,
        isCompleted: update.isCompleted,
      };
    });

    if (templatesChanged) {
      writeRecurringTemplates(templates);
    }
    return;
  }

  bundle.dailyRecurring = bundle.dailyRecurring.map((item) => {
    const update = updatesById.get(item.id);
    if (!update) return item;
    return { ...item, isCompleted: update.isCompleted };
  });
}

export const dayStore = {
  async getDayBoundaryDefaults(): Promise<DayBoundaryDefaults> {
    return readDayBoundaryDefaults();
  },

  async setDayBoundaryDefaults(input: DayBoundaryDefaults): Promise<void> {
    if (
      !HHMM_PATTERN.test(input.dayStartTimeHhmm)
      || !HHMM_PATTERN.test(input.dayEndTimeHhmm)
      || input.dayStartTimeHhmm >= input.dayEndTimeHhmm
    ) {
      return;
    }
    writeJson(StorageKeys.dayBoundaryDefaults, input);
  },

  async getTasks(dateIso: string): Promise<{ dayPlanId: string; tasks: Task[] }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    return { dayPlanId: bundle.id, tasks: bundle.tasks };
  },

  async replaceTasks(dateIso: string, tasks: TaskInput[]): Promise<void> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const replacedTaskIds = new Set(bundle.tasks.map((task) => task.id));
    const nextTasks: Task[] = tasks.map((input, index) => ({
      id: newId(),
      dayPlanId: bundle.id,
      title: input.title,
      notes: input.notes ?? null,
      priorityRank: index + 1,
      estimatedPomodoros: input.estimatedPomodoros ?? null,
      status: "pending",
    }));
    bundle.tasks = nextTasks;
    bundle.timeline = bundle.timeline.map((block) => {
      if (block.sourceTaskId && replacedTaskIds.has(block.sourceTaskId)) {
        return { ...block, sourceTaskId: null };
      }
      return block;
    });
    writeDayBundle(bundle);
  },

  async getRecurring(dateIso: string): Promise<{ dayPlanId: string; recurring: DailyRecurringItem[] }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    return { dayPlanId: bundle.id, recurring: bundle.dailyRecurring };
  },

  async updateRecurring(dateIso: string, updates: RecurringUpdate[]): Promise<void> {
    const bundle = loadOrCreateDayBundle(dateIso);
    applyRecurringUpdates(bundle, updates);
    syncAndSave(bundle);
  },

  async deleteRecurringTemplate(dateIso: string, recurringTemplateId: string): Promise<void> {
    const before = readRecurringTemplates();
    const nextTemplates = before.filter((template) => template.id !== recurringTemplateId);
    if (nextTemplates.length === before.length) return;
    writeRecurringTemplates(nextTemplates);
    const bundle = loadOrCreateDayBundle(dateIso);
    // An explicit delete: today's pomodoros of the item go too, completed ones included (the orphan sweep keeps those).
    for (const item of bundle.dailyRecurring.filter((entry) => entry.recurringTemplateId === recurringTemplateId)) {
      stripTimelineBlocksForRecurring(bundle, item.id);
    }
    bundle.dailyRecurring = materializeRecurringForDay(bundle.id, bundle.dailyRecurring);
    syncAndSave(bundle);
  },

  async setTaskCompletion(dateIso: string, taskId: string, completed: boolean): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    if (!bundle.tasks.some((task) => task.id === taskId)) return { ok: false };

    const affectedBlockIds = new Set(
      bundle.timeline
        .filter(
          (block) =>
            block.sourceTaskId === taskId && (block.blockType === "focus" || block.blockType === "break"),
        )
        .map((block) => block.id),
    );

    bundle.tasks = bundle.tasks.map((task) =>
      task.id === taskId ? { ...task, status: completed ? "completed" : "pending" } : task,
    );

    bundle.timeline = bundle.timeline.map((block) => {
      if (block.sourceTaskId !== taskId || (block.blockType !== "focus" && block.blockType !== "break")) {
        return block;
      }
      if (completed && block.status === "planned") {
        return { ...block, status: "completed" as const };
      }
      if (!completed && block.status === "completed") {
        return { ...block, status: "planned" as const };
      }
      return block;
    });

    if (
      completed
      && bundle.timerSession.activeBlockId
      && affectedBlockIds.has(bundle.timerSession.activeBlockId)
    ) {
      bundle.timerSession = {
        ...bundle.timerSession,
        activeBlockId: null,
        state: "idle",
        elapsedSeconds: 0,
        startedAt: null,
        pausedAt: null,
      };
    }

    writeDayBundle(bundle);
    return { ok: true };
  },

  async setRecurringCompletion(dateIso: string, dailyRecurringId: string, completed: boolean): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    if (!bundle.dailyRecurring.some((item) => item.id === dailyRecurringId)) return { ok: false };

    const affectedBlockIds = new Set(
      bundle.timeline
        .filter(
          (block) =>
            block.sourceDailyRecurringId === dailyRecurringId
            && (block.blockType === "focus" || block.blockType === "break" || block.blockType === "recurring_event"),
        )
        .map((block) => block.id),
    );

    bundle.dailyRecurring = bundle.dailyRecurring.map((item) =>
      item.id === dailyRecurringId ? { ...item, isCompleted: completed } : item,
    );

    bundle.timeline = bundle.timeline.map((block) => {
      if (block.sourceDailyRecurringId !== dailyRecurringId) return block;
      if (
        block.blockType !== "focus"
        && block.blockType !== "break"
        && block.blockType !== "recurring_event"
      ) {
        return block;
      }
      if (completed && block.status === "planned") {
        return { ...block, status: "completed" as const };
      }
      if (!completed && block.status === "completed") {
        return { ...block, status: "planned" as const };
      }
      return block;
    });

    if (
      completed
      && bundle.timerSession.activeBlockId
      && affectedBlockIds.has(bundle.timerSession.activeBlockId)
    ) {
      bundle.timerSession = {
        ...bundle.timerSession,
        activeBlockId: null,
        state: "idle",
        elapsedSeconds: 0,
        startedAt: null,
        pausedAt: null,
      };
    }

    writeDayBundle(bundle);
    return { ok: true };
  },

  /**
   * Changes the estimate. Lowering it below the number of placed pomodoros removes the latest planned one
   * (with its break); it never goes below the number already completed.
   */
  async adjustTaskEstimatedPomodoros(dateIso: string, taskId: string, delta: number): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const task = bundle.tasks.find((entry) => entry.id === taskId);
    if (!task) return { ok: false };

    const current = Math.max(1, task.estimatedPomodoros ?? 1);
    const next = Math.min(5, Math.max(1, current + delta));
    if (next === current) {
      return { ok: true };
    }

    const focusBlocks = bundle.timeline.filter((block) => block.blockType === "focus" && block.sourceTaskId === taskId);
    const completed = focusBlocks.filter((block) => block.status === "completed").length;
    if (next < completed) return { ok: false };

    const before = bundle.timeline;
    const timeline = removeLatestPlannedPomodoros(
      before,
      { sourceTaskId: taskId, sourceDailyRecurringId: null },
      focusBlocks.length - next,
    );
    const keptIds = new Set(timeline.map((block) => block.id));
    clearTimerIfActiveBlockInSet(bundle, new Set(before.filter((block) => !keptIds.has(block.id)).map((block) => block.id)));
    bundle.timeline = timeline;
    // Lowering the estimate never re-opens a finished task (it may have been ticked off by hand); raising it
    // re-opens one whose pomodoros are all done.
    const status = (entry: Task): Task["status"] => {
      if (delta < 0 && entry.status === "completed") return "completed";
      if (completed === 0) return entry.status;
      return completed >= next ? "completed" : "pending";
    };
    bundle.tasks = bundle.tasks.map((entry) =>
      entry.id === taskId ? { ...entry, estimatedPomodoros: next, status: status(entry) } : entry,
    );
    writeDayBundle(bundle);
    return { ok: true };
  },

  async createRecurringTemplateForDay(
    dateIso: string,
    input: RecurringTemplateInput,
  ): Promise<{ ok: boolean; recurring?: DailyRecurringItem[] }> {
    const validInput = parseRecurringTemplateInput(input);
    if (!validInput) return { ok: false };
    const templates = readRecurringTemplates();
    const maxSort = templates.reduce((current, template) => Math.max(current, template.sortOrder), -1);
    const isCalendar = validInput.kind === "calendar_event";
    const created: RecurringTemplate = normalizeRecurringTemplate({
      id: newId(),
      title: validInput.title,
      startTimeHhmm: validInput.startTimeHhmm ?? null,
      endTimeHhmm: validInput.endTimeHhmm ?? null,
      estimatedPomodoros: isCalendar ? null : clampRecurringPomodoros(validInput.estimatedPomodoros ?? 1),
      sortOrder: maxSort + 1,
      isActive: true,
      kind: validInput.kind ?? "task",
    });
    writeRecurringTemplates([...templates, created]);

    const bundle = loadOrCreateDayBundle(dateIso);
    bundle.dailyRecurring = materializeRecurringForDay(bundle.id, bundle.dailyRecurring);
    syncAndSave(bundle);
    return { ok: true, recurring: bundle.dailyRecurring };
  },

  async promoteTaskToRecurringTemplate(
    dateIso: string,
    taskId: string,
  ): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const task = bundle.tasks.find((t) => t.id === taskId);
    if (!task) return { ok: false };

    const focusForTask = bundle.timeline
      .filter((b) => b.sourceTaskId === taskId && b.blockType === "focus")
      .sort((a, b) => new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime());
    if (focusForTask.length === 0) return { ok: false };
    const firstStart = hhmmFromIsoLocal(focusForTask[0].startTimeIso);
    if (!firstStart || !HHMM_PATTERN.test(firstStart)) return { ok: false };
    const startHhmm = firstStart;
    const pomos = clampRecurringPomodoros(task.estimatedPomodoros ?? 1);

    const templates = readRecurringTemplates();
    const maxSort = templates.reduce((current, template) => Math.max(current, template.sortOrder), -1);
    const created: RecurringTemplate = normalizeRecurringTemplate({
      id: newId(),
      title: task.title,
      startTimeHhmm: startHhmm,
      endTimeHhmm: addMinutesToHhmm(startHhmm, pomos * FOCUS_SESSION_MINUTES),
      estimatedPomodoros: pomos,
      sortOrder: maxSort + 1,
      isActive: true,
      kind: "task",
    });
    writeRecurringTemplates([...templates, created]);

    bundle.tasks = bundle.tasks.filter((t) => t.id !== taskId);
    stripTimelineBlocksForTask(bundle, taskId);
    bundle.dailyRecurring = materializeRecurringForDay(bundle.id, bundle.dailyRecurring);
    syncAndSave(bundle);
    return { ok: true };
  },

  async promoteFixedEventToRecurringTemplate(
    dateIso: string,
    eventId: string,
  ): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const ev = bundle.fixedEvents.find((e) => e.id === eventId);
    if (!ev || isImportedEvent(ev)) return { ok: false };

    const startHhmm = hhmmFromIsoLocal(ev.startTimeIso);
    const endHhmm = hhmmFromIsoLocal(ev.endTimeIso);
    if (!startHhmm || !endHhmm || !calendarRangeHhmmValid(startHhmm, endHhmm)) {
      return { ok: false };
    }

    const templates = readRecurringTemplates();
    const maxSort = templates.reduce((current, template) => Math.max(current, template.sortOrder), -1);
    const created: RecurringTemplate = normalizeRecurringTemplate({
      id: newId(),
      title: ev.title,
      startTimeHhmm: startHhmm,
      endTimeHhmm: endHhmm,
      estimatedPomodoros: null,
      sortOrder: maxSort + 1,
      isActive: true,
      kind: "calendar_event",
    });
    writeRecurringTemplates([...templates, created]);

    bundle.fixedEvents = bundle.fixedEvents.filter((e) => e.id !== eventId);
    stripTimelineBlocksForEvent(bundle, eventId);
    bundle.dailyRecurring = materializeRecurringForDay(bundle.id, bundle.dailyRecurring);
    syncAndSave(bundle);
    return { ok: true };
  },

  async removeTaskById(
    dateIso: string,
    taskId: string,
  ): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    if (!bundle.tasks.some((t) => t.id === taskId)) return { ok: false };
    bundle.tasks = bundle.tasks.filter((t) => t.id !== taskId);
    stripTimelineBlocksForTask(bundle, taskId);
    syncAndSave(bundle);
    return { ok: true };
  },

  async removeFixedEventById(
    dateIso: string,
    eventId: string,
  ): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const event = bundle.fixedEvents.find((e) => e.id === eventId);
    if (!event) return { ok: false };
    if (isImportedEvent(event) && event.externalId !== undefined) {
      // Remembered so a re-import of the same calendar does not bring the meeting back.
      const dismissed = bundle.dismissedImportIds ?? [];
      if (!dismissed.includes(event.externalId)) {
        bundle.dismissedImportIds = [...dismissed, event.externalId];
      }
    }
    bundle.fixedEvents = bundle.fixedEvents.filter((e) => e.id !== eventId);
    stripTimelineBlocksForEvent(bundle, eventId);
    syncAndSave(bundle);
    return { ok: true };
  },

  async demoteRecurringTaskToOneOff(
    dateIso: string,
    dailyRecurringId: string,
  ): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const item = bundle.dailyRecurring.find(
      (entry) => entry.id === dailyRecurringId && (entry.kind ?? "task") !== "calendar_event",
    );
    if (!item) return { ok: false };

    const templates = readRecurringTemplates().filter((template) => template.id !== item.recurringTemplateId);
    writeRecurringTemplates(templates);

    const newTask: Task = {
      id: newId(),
      dayPlanId: bundle.id,
      title: item.titleSnapshot,
      notes: null,
      priorityRank: 1,
      estimatedPomodoros: clampRecurringPomodoros(item.estimatedPomodoros ?? 1),
      status: item.isCompleted ? "completed" : "pending",
    };
    const bumped = bundle.tasks.map((entry) => ({ ...entry, priorityRank: entry.priorityRank + 1 }));
    bundle.tasks = [newTask, ...bumped];
    // The recurring item's pomodoros become the task's, where they already sit.
    syncTimeline(bundle);
    bundle.timeline = bundle.timeline.map((block) =>
      block.sourceDailyRecurringId === item.id && isPomodoroBlock(block)
        ? { ...block, sourceTaskId: newTask.id, sourceDailyRecurringId: null }
        : block,
    );

    bundle.dailyRecurring = materializeRecurringForDay(bundle.id, bundle.dailyRecurring);
    syncAndSave(bundle);
    return { ok: true };
  },

  async demoteRecurringCalendarToOneOff(
    dateIso: string,
    dailyRecurringId: string,
  ): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const item = bundle.dailyRecurring.find((entry) => entry.id === dailyRecurringId && entry.kind === "calendar_event");
    if (!item || !item.startTimeSnapshotHhmm || !item.endTimeSnapshotHhmm) return { ok: false };

    const templates = readRecurringTemplates().filter((template) => template.id !== item.recurringTemplateId);
    writeRecurringTemplates(templates);

    bundle.fixedEvents.push({
      id: newId(),
      dayPlanId: bundle.id,
      title: item.titleSnapshot,
      startTimeIso: `${dateIso}T${item.startTimeSnapshotHhmm}:00`,
      endTimeIso: `${dateIso}T${item.endTimeSnapshotHhmm}:00`,
    });

    bundle.dailyRecurring = materializeRecurringForDay(bundle.id, bundle.dailyRecurring);
    syncAndSave(bundle);
    return { ok: true };
  },

  async getEvents(dateIso: string): Promise<{ dayPlanId: string; events: FixedEvent[] }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    return { dayPlanId: bundle.id, events: bundle.fixedEvents };
  },

  /** Rebuilds events without import fields (`source`, `calendarKey`, `externalId`); never use it for imported events. */
  async replaceEvents(dateIso: string, events: EventInput[]): Promise<void> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const replacedEventIds = new Set(bundle.fixedEvents.map((event) => event.id));
    const seen = new Set<string>();
    const nextEvents: FixedEvent[] = [];
    for (const input of events) {
      const title = input.title.trim();
      const startMs = new Date(input.startTimeIso).getTime();
      const endMs = new Date(input.endTimeIso).getTime();
      const key = eventKey(input);
      if (!title || Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs || seen.has(key)) continue;
      seen.add(key);
      nextEvents.push({
        id: newId(),
        dayPlanId: bundle.id,
        title,
        startTimeIso: input.startTimeIso,
        endTimeIso: input.endTimeIso,
      });
    }
    bundle.fixedEvents = nextEvents;
    bundle.timeline = bundle.timeline.map((block) => {
      if (block.sourceEventId && replacedEventIds.has(block.sourceEventId)) {
        return { ...block, sourceEventId: null };
      }
      return block;
    });
    writeDayBundle(bundle);
  },

  /** Reconciles the day's timeline with its events and recurring items (see `syncTimeline`) and saves it. */
  async syncDay(dateIso: string): Promise<void> {
    syncAndSave(loadOrCreateDayBundle(dateIso));
  },

  /** Adds a task to the bottom of the list, off the calendar. */
  async addTask(dateIso: string, input: TaskInput): Promise<{ ok: boolean; taskId?: string }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const taskId = addTaskToBundle(bundle, input);
    if (!taskId) return { ok: false };
    syncAndSave(bundle);
    return { ok: true, taskId };
  },

  /**
   * Places the task's pomodoros that are not on the calendar yet, starting at `startTimeIso` with the spill
   * rule. Pomodoros that would end after `dayEndTimeHhmm` stay off the calendar (`unplacedCount`).
   */
  async placeTask(
    dateIso: string,
    taskId: string,
    startTimeIso: string,
    dayEndTimeHhmm: string,
  ): Promise<PlaceTaskResult> {
    const bundle = loadOrCreateDayBundle(dateIso);
    syncTimeline(bundle);
    const result = placeTaskInBundle(bundle, taskId, new Date(startTimeIso).getTime(), dayEndTimeHhmm);
    if (result.ok) writeDayBundle(bundle);
    return result;
  },

  /**
   * Takes the task's planned pomodoros (and their breaks) off the calendar; completed ones stay.
   * The task stays in the list, and the timer resets if it was on a removed block.
   */
  async unplaceTask(dateIso: string, taskId: string): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    if (!bundle.tasks.some((task) => task.id === taskId)) return { ok: false };
    // Legacy breaks pick up the task id first, so they leave with their pomodoro.
    syncTimeline(bundle);
    const plannedFocus = bundle.timeline.filter(
      (block) => block.sourceTaskId === taskId && block.blockType === "focus" && block.status === "planned",
    );
    const removedIds = new Set(plannedFocus.map((block) => block.id));
    for (const block of bundle.timeline) {
      if (
        block.blockType === "break"
        && block.sourceTaskId === taskId
        && block.status === "planned"
        && plannedFocus.some((focus) => startsAtEndOf(block, focus))
      ) {
        removedIds.add(block.id);
      }
    }
    clearTimerIfActiveBlockInSet(bundle, removedIds);
    bundle.timeline = bundle.timeline.filter((block) => !removedIds.has(block.id));
    syncAndSave(bundle);
    return { ok: true };
  },

  /** Adds a task to the bottom of the list and places it at `preferredStartHhmm` with the spill rule. */
  async appendTaskWithPreferredStart(
    dateIso: string,
    input: TaskInput,
    preferredStartHhmm: string,
    dayEndTimeHhmm: string,
  ): Promise<{ ok: boolean; taskId?: string }> {
    if (!HHMM_PATTERN.test(preferredStartHhmm)) return { ok: false };
    const bundle = loadOrCreateDayBundle(dateIso);
    const taskId = addTaskToBundle(bundle, input);
    if (!taskId) return { ok: false };
    syncTimeline(bundle);
    placeTaskInBundle(bundle, taskId, localMsOnDay(dateIso, preferredStartHhmm), dayEndTimeHhmm);
    writeDayBundle(bundle);
    return { ok: true, taskId };
  },

  /** Appends one fixed event and puts its block on the timeline; nothing else moves. */
  async appendFixedEvent(dateIso: string, input: EventInput): Promise<{ ok: boolean }> {
    const title = input.title.trim();
    const startMs = new Date(input.startTimeIso).getTime();
    const endMs = new Date(input.endTimeIso).getTime();
    if (!title || Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs) {
      return { ok: false };
    }
    const bundle = loadOrCreateDayBundle(dateIso);
    bundle.fixedEvents.push({
      id: newId(),
      dayPlanId: bundle.id,
      title,
      startTimeIso: input.startTimeIso,
      endTimeIso: input.endTimeIso,
    });
    syncAndSave(bundle);
    return { ok: true };
  },

  /**
   * Starts the day over: every task goes back to the list, completions and the timer are cleared, and
   * recurring items are laid out at their set time again. Events stay.
   */
  async resetDay(dateIso: string): Promise<void> {
    const bundle = loadOrCreateDayBundle(dateIso);
    bundle.timeline = [];
    bundle.tasks = bundle.tasks.map((task) => ({ ...task, status: "pending" }));
    bundle.dailyRecurring = bundle.dailyRecurring.map((item) => ({ ...item, isCompleted: false }));
    bundle.timerSession = emptyTimerSession(bundle.id);
    syncAndSave(bundle);
  },

  async clearDay(dateIso: string): Promise<{
    dayPlanId: string;
    tasks: Task[];
    events: FixedEvent[];
    timeline: ScheduleBlock[];
    recurring: DailyRecurringItem[];
    session: TimerSession;
  }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    bundle.tasks = [];
    // Imported meetings are still happening; only "Remove imported events" or a single delete drops them.
    bundle.fixedEvents = bundle.fixedEvents.filter(isImportedEvent);
    bundle.timeline = [];
    bundle.dailyRecurring = [];
    bundle.timerSession = emptyTimerSession(bundle.id);
    bundle.dailyRecurring = materializeRecurringForDay(bundle.id, []);
    syncAndSave(bundle);
    return {
      dayPlanId: bundle.id,
      tasks: bundle.tasks,
      events: bundle.fixedEvents,
      timeline: bundle.timeline,
      recurring: bundle.dailyRecurring,
      session: bundle.timerSession,
    };
  },

  async getTimeline(dateIso: string): Promise<{ dayPlanId: string; blocks: ScheduleBlock[] }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    return { dayPlanId: bundle.id, blocks: bundle.timeline };
  },

  async markBlockCompleted(dateIso: string, blockId: string): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const target = bundle.timeline.find((block) => block.id === blockId);
    if (!target) return { ok: false };

    const recurringId = target.sourceDailyRecurringId;
    const completeAllRecurringFocuses =
      Boolean(recurringId) && target.blockType === "focus";

    bundle.timeline = bundle.timeline.map((block) => {
      if (block.id === blockId) {
        return { ...block, status: "completed" };
      }
      if (
        completeAllRecurringFocuses
        && block.sourceDailyRecurringId === recurringId
        && block.blockType === "focus"
      ) {
        return { ...block, status: "completed" as const };
      }
      return block;
    });

    if (target.sourceTaskId && target.blockType === "focus") {
      const completedFocus = bundle.timeline.filter(
        (block) => block.sourceTaskId === target.sourceTaskId && block.blockType === "focus" && block.status === "completed",
      ).length;
      bundle.tasks = bundle.tasks.map((task) =>
        task.id === target.sourceTaskId && completedFocus >= Math.max(1, task.estimatedPomodoros ?? 1)
          ? { ...task, status: "completed" }
          : task,
      );
    }

    if (completeAllRecurringFocuses && recurringId) {
      bundle.dailyRecurring = bundle.dailyRecurring.map((item) =>
        item.id === recurringId ? { ...item, isCompleted: true } : item,
      );
    }

    if (target.blockType === "recurring_event" && target.sourceDailyRecurringId) {
      const rid = target.sourceDailyRecurringId;
      bundle.dailyRecurring = bundle.dailyRecurring.map((item) =>
        item.id === rid ? { ...item, isCompleted: true } : item,
      );
    }

    writeDayBundle(bundle);
    return { ok: true };
  },

  async revertBlockCompletion(dateIso: string, blockId: string): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const target = bundle.timeline.find((block) => block.id === blockId);
    if (!target || target.status !== "completed") return { ok: false };

    const recurringId = target.sourceDailyRecurringId;
    const reopenAllRecurringFocuses =
      Boolean(recurringId) && target.blockType === "focus";

    const reopenedIds = new Set(
      bundle.timeline
        .filter((block) =>
          block.id === blockId
          || (reopenAllRecurringFocuses && block.sourceDailyRecurringId === recurringId && block.blockType === "focus"))
        .map((block) => block.id),
    );
    // A break that ran out is completed too; reopen it with its pomodoro, or running that again would skip it.
    const reopenedFocuses = bundle.timeline.filter((block) => reopenedIds.has(block.id) && block.blockType === "focus");
    bundle.timeline = bundle.timeline.map((block) => {
      const isBreakOfReopened =
        block.blockType === "break"
        && reopenedFocuses.some((focus) => sameSource(focus, block) && startsAtEndOf(block, focus));
      return reopenedIds.has(block.id) || isBreakOfReopened ? { ...block, status: "planned" as const } : block;
    });

    if (target.sourceTaskId && target.blockType === "focus") {
      bundle.tasks = bundle.tasks.map((task) =>
        task.id === target.sourceTaskId ? { ...task, status: "pending" as const } : task,
      );
    }

    if (reopenAllRecurringFocuses && recurringId) {
      bundle.dailyRecurring = bundle.dailyRecurring.map((item) =>
        item.id === recurringId ? { ...item, isCompleted: false } : item,
      );
    }

    if (target.blockType === "recurring_event" && target.sourceDailyRecurringId) {
      const rid = target.sourceDailyRecurringId;
      bundle.dailyRecurring = bundle.dailyRecurring.map((item) =>
        item.id === rid ? { ...item, isCompleted: false } : item,
      );
    }

    writeDayBundle(bundle);
    return { ok: true };
  },

  async updateFocusSession(
    dateIso: string,
    blockId: string,
    input: { label: string; startTimeIso: string; focusEndTimeIso: string; breakEndTimeIso: string },
  ): Promise<{ ok: boolean }> {
    const label = input.label.trim();
    if (
      !label
      || Number.isNaN(new Date(input.startTimeIso).getTime())
      || Number.isNaN(new Date(input.focusEndTimeIso).getTime())
      || Number.isNaN(new Date(input.breakEndTimeIso).getTime())
    ) {
      return { ok: false };
    }
    const bundle = loadOrCreateDayBundle(dateIso);
    const focusBlock = bundle.timeline.find((block) => block.id === blockId && block.blockType === "focus");
    if (!focusBlock) return { ok: false };

    const previousFocusEnd = focusBlock.endTimeIso;
    const breakBlock = bundle.timeline
      .filter(
        (block) => block.blockType === "break" && block.startTimeIso === previousFocusEnd && sameSource(block, focusBlock),
      )
      .sort((a, b) => a.sequenceIndex - b.sequenceIndex)[0];

    bundle.timeline = bundle.timeline.map((block) => {
      if (block.id === focusBlock.id) {
        return { ...block, label, startTimeIso: input.startTimeIso, endTimeIso: input.focusEndTimeIso };
      }
      if (breakBlock && block.id === breakBlock.id) {
        return { ...block, startTimeIso: input.focusEndTimeIso, endTimeIso: input.breakEndTimeIso };
      }
      return block;
    });

    if (focusBlock.sourceTaskId) {
      bundle.tasks = bundle.tasks.map((task) =>
        task.id === focusBlock.sourceTaskId ? { ...task, title: label } : task,
      );
      bundle.timeline = bundle.timeline.map((block) =>
        block.sourceTaskId === focusBlock.sourceTaskId && block.blockType === "focus" ? { ...block, label } : block,
      );
    } else if (focusBlock.sourceDailyRecurringId) {
      const recurringId = focusBlock.sourceDailyRecurringId;
      bundle.timeline = bundle.timeline.map((block) =>
        block.sourceDailyRecurringId === recurringId && block.blockType === "focus" ? { ...block, label } : block,
      );
      bundle.dailyRecurring = bundle.dailyRecurring.map((item) =>
        item.id === recurringId ? { ...item, titleSnapshot: label } : item,
      );
    }

    writeDayBundle(bundle);
    return { ok: true };
  },

  /**
   * Moves several pomodoros at once, each with its own break. Every break is matched before anything moves,
   * so a pomodoro can take the place another one is leaving. Nothing changes unless every move is valid.
   */
  async moveFocusSessions(
    dateIso: string,
    moves: { blockId: string; startTimeIso: string }[],
  ): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const shiftMsById = new Map<string, number>();
    for (const { blockId, startTimeIso } of moves) {
      const focus = bundle.timeline.find((block) => block.id === blockId && block.blockType === "focus");
      const shiftMs = focus ? new Date(startTimeIso).getTime() - new Date(focus.startTimeIso).getTime() : Number.NaN;
      if (!focus || Number.isNaN(shiftMs)) return { ok: false };
      shiftMsById.set(focus.id, shiftMs);
      const ownBreak = bundle.timeline.find(
        (block) =>
          block.blockType === "break" && !shiftMsById.has(block.id) && sameSource(block, focus) && startsAtEndOf(block, focus),
      );
      if (ownBreak) shiftMsById.set(ownBreak.id, shiftMs);
    }
    const shifted = (iso: string, shiftMs: number) => new Date(new Date(iso).getTime() + shiftMs).toISOString();
    bundle.timeline = bundle.timeline.map((block) => {
      const shiftMs = shiftMsById.get(block.id);
      return shiftMs === undefined
        ? block
        : { ...block, startTimeIso: shifted(block.startTimeIso, shiftMs), endTimeIso: shifted(block.endTimeIso, shiftMs) };
    });
    writeDayBundle(bundle);
    return { ok: true };
  },

  async updateTimelineEvent(
    dateIso: string,
    blockId: string,
    input: { label: string; startTimeIso: string; endTimeIso: string },
  ): Promise<{ ok: boolean }> {
    const label = input.label.trim();
    const startMs = new Date(input.startTimeIso).getTime();
    const endMs = new Date(input.endTimeIso).getTime();
    if (!label || Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs) {
      return { ok: false };
    }
    const bundle = loadOrCreateDayBundle(dateIso);
    const target = bundle.timeline.find(
      (block) =>
        block.id === blockId && (block.blockType === "fixed_event" || block.blockType === "recurring_event"),
    );
    if (!target) return { ok: false };
    if (
      target.blockType === "fixed_event"
      && bundle.fixedEvents.some((event) => event.id === target.sourceEventId && isImportedEvent(event))
    ) {
      return { ok: false };
    }

    let recurringWallTimes: { startHhmm: string; endHhmm: string } | null = null;
    if (target.blockType === "recurring_event" && target.sourceDailyRecurringId) {
      const startHhmm = hhmmFromIsoLocal(input.startTimeIso);
      const endHhmm = hhmmFromIsoLocal(input.endTimeIso);
      if (!startHhmm || !endHhmm || !calendarRangeHhmmValid(startHhmm, endHhmm)) {
        return { ok: false };
      }
      recurringWallTimes = { startHhmm, endHhmm };
    }

    bundle.timeline = bundle.timeline.map((block) =>
      block.id === blockId
        ? { ...block, label, startTimeIso: input.startTimeIso, endTimeIso: input.endTimeIso }
        : block,
    );

    if (target.blockType === "fixed_event" && target.sourceEventId) {
      const eventId = target.sourceEventId;
      bundle.fixedEvents = bundle.fixedEvents.map((event) =>
        event.id === eventId
          ? {
              ...event,
              title: label,
              startTimeIso: input.startTimeIso,
              endTimeIso: input.endTimeIso,
            }
          : event,
      );
    }

    if (target.blockType === "recurring_event" && target.sourceDailyRecurringId && recurringWallTimes) {
      const { startHhmm, endHhmm } = recurringWallTimes;
      const rid = target.sourceDailyRecurringId;
      bundle.dailyRecurring = bundle.dailyRecurring.map((item) =>
        item.id === rid
          ? { ...item, titleSnapshot: label, startTimeSnapshotHhmm: startHhmm, endTimeSnapshotHhmm: endHhmm }
          : item,
      );
      const templates = readRecurringTemplates();
      const itemRow = bundle.dailyRecurring.find((item) => item.id === rid);
      if (itemRow) {
        const templateIndex = templates.findIndex((template) => template.id === itemRow.recurringTemplateId);
        if (templateIndex !== -1) {
          templates[templateIndex] = {
            ...templates[templateIndex],
            title: label,
            startTimeHhmm: startHhmm,
            endTimeHhmm: endHhmm,
            estimatedPomodoros: null,
          };
          writeRecurringTemplates(templates);
        }
      }
    }

    writeDayBundle(bundle);
    return { ok: true };
  },

  async getCalendarImportRecord(): Promise<CalendarImportRecord> {
    return readCalendarImportRecord();
  },

  async saveCalendarImportPrefs(
    prefs: Pick<CalendarImportRecord, "calendarPicks" | "includeFree" | "ownerEmail">,
  ): Promise<void> {
    const record = readCalendarImportRecord();
    writeCalendarImportRecord({
      ...record,
      calendarPicks: prefs.calendarPicks,
      includeFree: prefs.includeFree,
      ownerEmail: prefs.ownerEmail,
    });
  },

  /**
   * Merges today's pieces into today's bundle; only imported event blocks change, so placed tasks stay put.
   * Later days in the 7-day window are parked in `pending` so their bundles (and recurring items) are not
   * created before the day is opened. Pieces of calendars in `replacedCalendarKeys` replace earlier ones.
   */
  async importCalendarEvents(
    todayIso: string,
    pieces: ImportInput[],
    replacedCalendarKeys: string[],
  ): Promise<void> {
    const replaced = new Set(replacedCalendarKeys);
    const piecesFor = (dateIso: string): ImportInput[] => pieces.filter((piece) => piece.dateIso === dateIso);

    const record = readCalendarImportRecord();
    const pending: Record<string, ImportInput[]> = {};
    for (const [dateIso, datePieces] of Object.entries(record.pending)) {
      // Today's imported events now come straight from this import; an older pending copy must not override them.
      if (dateIso > todayIso) pending[dateIso] = datePieces;
    }
    for (let offset = 1; offset <= IMPORT_LATER_DAYS; offset += 1) {
      const dateIso = addDaysIso(todayIso, offset);
      const next = (pending[dateIso] ?? []).filter((piece) => !replaced.has(piece.calendarKey)).concat(piecesFor(dateIso));
      if (next.length > 0) pending[dateIso] = next;
      else delete pending[dateIso];
    }
    writeCalendarImportRecord({ ...record, pending, lastImportedAt: nowIso() });

    const bundle = loadOrCreateDayBundle(todayIso);
    mergeImportedIntoBundle(bundle, piecesFor(todayIso), replaced);
    syncAndSave(bundle);
  },

  /** Applies the pieces parked for `dateIso` by an earlier import, once. */
  async applyPendingImport(dateIso: string): Promise<{ applied: boolean }> {
    const record = readCalendarImportRecord();
    const pieces = record.pending[dateIso];
    if (!pieces) return { applied: false };

    const bundle = loadOrCreateDayBundle(dateIso);
    mergeImportedIntoBundle(bundle, pieces, new Set(pieces.map((piece) => piece.calendarKey)));
    delete record.pending[dateIso];
    writeCalendarImportRecord(record);
    syncAndSave(bundle);
    return { applied: true };
  },

  /** Drops every imported event from today and forgets deleted ones and pending days. */
  async removeImportedEvents(todayIso: string): Promise<void> {
    const bundle = loadOrCreateDayBundle(todayIso);
    for (const event of bundle.fixedEvents.filter(isImportedEvent)) {
      stripTimelineBlocksForEvent(bundle, event.id);
    }
    bundle.fixedEvents = bundle.fixedEvents.filter((event) => !isImportedEvent(event));
    bundle.dismissedImportIds = [];
    const record = readCalendarImportRecord();
    writeCalendarImportRecord({ ...record, pending: {}, lastImportedAt: null });
    syncAndSave(bundle);
  },

  async getTimerSession(dateIso: string): Promise<{ dayPlanId: string; session: TimerSession }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    return { dayPlanId: bundle.id, session: bundle.timerSession };
  },

  async upsertTimerSession(dateIso: string, session: Partial<TimerSession>): Promise<void> {
    const bundle = loadOrCreateDayBundle(dateIso);
    bundle.timerSession = {
      id: session.id ?? bundle.timerSession.id ?? newId(),
      dayPlanId: bundle.id,
      activeBlockId: session.activeBlockId ?? null,
      state: session.state ?? "idle",
      startedAt: session.startedAt ?? null,
      pausedAt: session.pausedAt ?? null,
      elapsedSeconds: session.elapsedSeconds ?? 0,
    };
    writeDayBundle(bundle);
  },
};

export type { CalendarImportRecord, DayBundle };
