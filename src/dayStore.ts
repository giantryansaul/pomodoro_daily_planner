import { mergeImportedEvents } from "./calendarImport/mergeImported";
import type { ImportInput } from "./calendarImport/types";
import { type GeneratePlanOptions, FOCUS_SESSION_MINUTES, generatePlan } from "./planner";
import { addDaysIso, localDateIso } from "./planner/constants";
import { StorageKeys, readJson, writeJson } from "./storage/local";
import type {
  DailyRecurringItem,
  DayBoundaryDefaults,
  EventInput,
  FixedEvent,
  PlannerResult,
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

interface PlannerWindowInput {
  dayStartTimeHhmm?: string;
  dayEndTimeHhmm?: string;
}

const DEFAULT_DAY_START_TIME = "07:00";
const DEFAULT_DAY_END_TIME = "19:00";
const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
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

function dailyRecurringToFixedEvent(dateIso: string, dayPlanId: string, item: DailyRecurringItem): FixedEvent | null {
  if (!item.startTimeSnapshotHhmm) return null;
  const start = new Date(`${dateIso}T${item.startTimeSnapshotHhmm}:00`);
  if (Number.isNaN(start.getTime())) return null;

  if (item.kind === "calendar_event") {
    if (!item.endTimeSnapshotHhmm) return null;
    let end = new Date(`${dateIso}T${item.endTimeSnapshotHhmm}:00`);
    if (Number.isNaN(end.getTime())) return null;
    if (end.getTime() <= start.getTime()) {
      end = new Date(end.getTime() + 24 * 60 * 60 * 1000);
    }
    return {
      id: item.id,
      dayPlanId,
      title: item.titleSnapshot,
      startTimeIso: start.toISOString(),
      endTimeIso: end.toISOString(),
    };
  }

  const pomos = clampRecurringPomodoros(item.estimatedPomodoros ?? 1);
  const end = new Date(start.getTime() + pomos * FOCUS_SESSION_MINUTES * 60_000);
  return {
    id: item.id,
    dayPlanId,
    title: item.titleSnapshot,
    startTimeIso: start.toISOString(),
    endTimeIso: end.toISOString(),
  };
}

/**
 * Blocks that survive a re-plan: anything not `planned` (completed work) plus the block the timer
 * is on, with its paired break, so a running or paused pomodoro is never pulled out from under the user.
 */
function blocksKeptAcrossReplan(bundle: DayBundle): ScheduleBlock[] {
  const activeId = bundle.timerSession.activeBlockId;
  const active = activeId ? bundle.timeline.find((block) => block.id === activeId) : undefined;
  const activePairedBreak = active?.blockType === "focus"
    ? bundle.timeline.find((block) => block.blockType === "break" && block.startTimeIso === active.endTimeIso)
    : undefined;
  return bundle.timeline.filter(
    (block) => block.status !== "planned" || block === active || block === activePairedBreak,
  );
}

function replacePlannedTimeline(bundle: DayBundle, keptBlocks: ScheduleBlock[], newPlannedBlocks: ScheduleBlock[]): void {
  const keptIds = new Set(keptBlocks.map((block) => block.id));
  if (bundle.timerSession.activeBlockId && !keptIds.has(bundle.timerSession.activeBlockId)) {
    bundle.timerSession = {
      ...bundle.timerSession,
      activeBlockId: null,
    };
  }
  bundle.timeline = [...keptBlocks, ...newPlannedBlocks];
}

/** Start times of each task's planned focus sessions that a re-plan is about to replace, in order. */
function plannedFocusStartsByTaskId(bundle: DayBundle, keptBlocks: ScheduleBlock[]): Record<string, string[]> {
  const kept = new Set(keptBlocks);
  const startsByTaskId: Record<string, string[]> = {};
  bundle.timeline
    .filter((block) => block.blockType === "focus" && block.sourceTaskId && !kept.has(block))
    .sort((a, b) => new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime())
    .forEach((block) => {
      (startsByTaskId[block.sourceTaskId!] ??= []).push(block.startTimeIso);
    });
  return startsByTaskId;
}

/**
 * Re-plans the day and saves it. Tasks stay where they were on the timeline unless `reflow` is set,
 * so adding or removing one item does not repack every other task into the morning.
 */
function generateAndPersist(
  bundle: DayBundle,
  plannerWindow: PlannerWindowInput,
  planOptions?: GeneratePlanOptions,
  { reflow = false }: { reflow?: boolean } = {},
): PlannerResult {
  const keptBlocks = blocksKeptAcrossReplan(bundle);
  const preferredFocusStartsIsoByTaskId = reflow ? undefined : plannedFocusStartsByTaskId(bundle, keptBlocks);
  const keptPlannedFocusCount = (matches: (block: ScheduleBlock) => boolean): number =>
    keptBlocks.filter((block) => block.status === "planned" && block.blockType === "focus" && matches(block)).length;

  // Completed work is already on the timeline; only plan what is left.
  const tasksToPlan: Task[] = bundle.tasks
    .filter((task) => task.status !== "completed")
    .map((task) => ({
      ...task,
      estimatedPomodoros:
        Math.max(1, task.estimatedPomodoros ?? 1) - keptPlannedFocusCount((block) => block.sourceTaskId === task.id),
    }))
    .filter((task) => task.estimatedPomodoros > 0);

  const keptEventIds = new Set(keptBlocks.map((block) => block.sourceEventId).filter(Boolean));
  const fixedEventsToPlan = bundle.fixedEvents.filter((event) => !keptEventIds.has(event.id));

  const recurringTaskWindows: FixedEvent[] = [];
  const recurringCalendarEvents: FixedEvent[] = [];
  for (const item of bundle.dailyRecurring) {
    if (item.isCompleted) continue;
    const fe = dailyRecurringToFixedEvent(bundle.dateIso, bundle.id, item);
    if (!fe) continue;
    if (item.kind === "calendar_event") {
      if (keptBlocks.some((block) => block.sourceDailyRecurringId === item.id)) continue;
      recurringCalendarEvents.push(fe);
    } else {
      const alreadyKept = keptPlannedFocusCount((block) => block.sourceDailyRecurringId === item.id);
      const shortenedEnd = new Date(fe.endTimeIso).getTime() - alreadyKept * FOCUS_SESSION_MINUTES * 60_000;
      if (shortenedEnd <= new Date(fe.startTimeIso).getTime()) continue;
      recurringTaskWindows.push({ ...fe, endTimeIso: new Date(shortenedEnd).toISOString() });
    }
  }
  const result = generatePlan(
    bundle.dateIso,
    tasksToPlan,
    fixedEventsToPlan,
    bundle.id,
    recurringTaskWindows,
    recurringCalendarEvents,
    parsePlannerWindow(plannerWindow),
    { preferredFocusStartsIsoByTaskId, ...planOptions, occupiedRanges: keptBlocks },
  );
  replacePlannedTimeline(bundle, keptBlocks, result.blocks);
  writeDayBundle(bundle);
  return result;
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

function parsePlannerWindow(input: PlannerWindowInput): PlannerWindowInput {
  const { dayStartTimeHhmm, dayEndTimeHhmm } = input;
  if (
    typeof dayStartTimeHhmm !== "string"
    || typeof dayEndTimeHhmm !== "string"
    || !HHMM_PATTERN.test(dayStartTimeHhmm)
    || !HHMM_PATTERN.test(dayEndTimeHhmm)
    || dayStartTimeHhmm >= dayEndTimeHhmm
  ) {
    return {};
  }
  return { dayStartTimeHhmm, dayEndTimeHhmm };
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
    writeDayBundle(bundle);
  },

  async deleteRecurringTemplate(dateIso: string, recurringTemplateId: string): Promise<void> {
    const before = readRecurringTemplates();
    const nextTemplates = before.filter((template) => template.id !== recurringTemplateId);
    if (nextTemplates.length === before.length) return;
    writeRecurringTemplates(nextTemplates);
    const bundle = loadOrCreateDayBundle(dateIso);
    bundle.dailyRecurring = materializeRecurringForDay(bundle.id, bundle.dailyRecurring);
    const defaults = readDayBoundaryDefaults();
    if (bundle.timeline.length > 0) {
      generateAndPersist(bundle, {
        dayStartTimeHhmm: defaults.dayStartTimeHhmm,
        dayEndTimeHhmm: defaults.dayEndTimeHhmm,
      });
    } else {
      writeDayBundle(bundle);
    }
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

  async adjustTaskEstimatedPomodoros(
    dateIso: string,
    taskId: string,
    delta: number,
    plannerWindow: PlannerWindowInput,
  ): Promise<{ ok: boolean }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    const task = bundle.tasks.find((entry) => entry.id === taskId);
    if (!task) return { ok: false };

    const current = Math.max(1, task.estimatedPomodoros ?? 1);
    const next = Math.min(5, Math.max(1, current + delta));
    if (next === current) {
      return { ok: true };
    }

    const focusesForTask = bundle.timeline.filter(
      (b) => b.sourceTaskId === taskId && b.blockType === "focus",
    );
    const plannedFirst = focusesForTask
      .filter((b) => b.status === "planned")
      .sort((a, b) => new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime())[0];
    const anchorFocus =
      plannedFirst
      ?? focusesForTask.sort(
        (a, b) => new Date(a.startTimeIso).getTime() - new Date(b.startTimeIso).getTime(),
      )[0];

    const planOptions: GeneratePlanOptions | undefined =
      anchorFocus != null
        ? { preferredFirstFocusStartIsoByTaskId: { [taskId]: anchorFocus.startTimeIso } }
        : undefined;

    bundle.tasks = bundle.tasks.map((entry) =>
      entry.id === taskId ? { ...entry, estimatedPomodoros: next } : entry,
    );
    generateAndPersist(bundle, parsePlannerWindow(plannerWindow), planOptions);
    return { ok: true };
  },

  async createRecurringTemplateForDay(
    dateIso: string,
    input: RecurringTemplateInput,
  ): Promise<{ ok: boolean; recurring?: DailyRecurringItem[]; result?: PlannerResult }> {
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
    const defaults = readDayBoundaryDefaults();
    const result = generateAndPersist(bundle, {
      dayStartTimeHhmm: defaults.dayStartTimeHhmm,
      dayEndTimeHhmm: defaults.dayEndTimeHhmm,
    });
    return { ok: true, recurring: bundle.dailyRecurring, result };
  },

  async promoteTaskToRecurringTemplate(
    dateIso: string,
    taskId: string,
    plannerWindow: PlannerWindowInput,
  ): Promise<{ ok: boolean; result?: PlannerResult }> {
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
    const result = generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
    return { ok: true, result };
  },

  async promoteFixedEventToRecurringTemplate(
    dateIso: string,
    eventId: string,
    plannerWindow: PlannerWindowInput,
  ): Promise<{ ok: boolean; result?: PlannerResult }> {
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
    const result = generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
    return { ok: true, result };
  },

  async removeTaskById(
    dateIso: string,
    taskId: string,
    plannerWindow: PlannerWindowInput,
  ): Promise<{ ok: boolean; result?: PlannerResult }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    if (!bundle.tasks.some((t) => t.id === taskId)) return { ok: false };
    bundle.tasks = bundle.tasks.filter((t) => t.id !== taskId);
    stripTimelineBlocksForTask(bundle, taskId);
    const result = generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
    return { ok: true, result };
  },

  async removeFixedEventById(
    dateIso: string,
    eventId: string,
    plannerWindow: PlannerWindowInput,
  ): Promise<{ ok: boolean; result?: PlannerResult }> {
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
    const result = generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
    return { ok: true, result };
  },

  async demoteRecurringTaskToOneOff(
    dateIso: string,
    dailyRecurringId: string,
    plannerWindow: PlannerWindowInput,
  ): Promise<{ ok: boolean; result?: PlannerResult }> {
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

    bundle.dailyRecurring = materializeRecurringForDay(bundle.id, bundle.dailyRecurring);
    const result = generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
    return { ok: true, result };
  },

  async demoteRecurringCalendarToOneOff(
    dateIso: string,
    dailyRecurringId: string,
    plannerWindow: PlannerWindowInput,
  ): Promise<{ ok: boolean; result?: PlannerResult }> {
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
    const result = generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
    return { ok: true, result };
  },

  async getEvents(dateIso: string): Promise<{ dayPlanId: string; events: FixedEvent[] }> {
    const bundle = loadOrCreateDayBundle(dateIso);
    return { dayPlanId: bundle.id, events: bundle.fixedEvents };
  },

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

  async generatePlan(dateIso: string, plannerWindow: PlannerWindowInput): Promise<PlannerResult> {
    const bundle = loadOrCreateDayBundle(dateIso);
    return generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
  },

  /**
   * Repacks planned blocks into the earliest free time around existing progress; unlike `resetAndGenerate`,
   * never clears completions or the timer.
   */
  async regenerateTimeline(dateIso: string, plannerWindow: PlannerWindowInput): Promise<PlannerResult> {
    const bundle = loadOrCreateDayBundle(dateIso);
    return generateAndPersist(bundle, parsePlannerWindow(plannerWindow), undefined, { reflow: true });
  },

  /**
   * Prepends a task (priority 1) and regenerates the timeline with a preferred start for its first focus block.
   */
  async appendTaskWithPreferredStart(
    dateIso: string,
    input: TaskInput,
    preferredStartHhmm: string,
    plannerWindow: PlannerWindowInput,
  ): Promise<{ ok: boolean; taskId?: string; result?: PlannerResult }> {
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) return { ok: false };
    if (!HHMM_PATTERN.test(preferredStartHhmm)) return { ok: false };
    const bundle = loadOrCreateDayBundle(dateIso);
    const taskId = newId();
    const newTask: Task = {
      id: taskId,
      dayPlanId: bundle.id,
      title,
      notes: input.notes ?? null,
      priorityRank: 1,
      estimatedPomodoros: input.estimatedPomodoros ?? null,
      status: "pending",
    };
    const bumped = bundle.tasks.map((task) => ({ ...task, priorityRank: task.priorityRank + 1 }));
    bundle.tasks = [newTask, ...bumped];
    const preferredIso = new Date(`${dateIso}T${preferredStartHhmm}:00`).toISOString();
    const result = generateAndPersist(bundle, parsePlannerWindow(plannerWindow), {
      preferredFirstFocusStartIsoByTaskId: { [taskId]: preferredIso },
    });
    return { ok: true, taskId, result };
  },

  /** Appends one fixed event and regenerates the planned timeline. */
  async appendFixedEventAndGeneratePlan(
    dateIso: string,
    input: EventInput,
    plannerWindow: PlannerWindowInput,
  ): Promise<{ ok: boolean; result?: PlannerResult }> {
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
    const result = generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
    return { ok: true, result };
  },

  async resetAndGenerate(dateIso: string, plannerWindow: PlannerWindowInput): Promise<PlannerResult> {
    const bundle = loadOrCreateDayBundle(dateIso);
    bundle.timeline = [];
    bundle.tasks = bundle.tasks.map((task) => ({ ...task, status: "pending" }));
    bundle.dailyRecurring = bundle.dailyRecurring.map((item) => ({ ...item, isCompleted: false }));
    bundle.timerSession = emptyTimerSession(bundle.id);
    return generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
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
    writeDayBundle(bundle);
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

    if (target.sourceTaskId) {
      bundle.tasks = bundle.tasks.map((task) =>
        task.id === target.sourceTaskId ? { ...task, status: "completed" } : task,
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

    bundle.timeline = bundle.timeline.map((block) => {
      if (reopenAllRecurringFocuses && block.sourceDailyRecurringId === recurringId && block.blockType === "focus") {
        return { ...block, status: "planned" as const };
      }
      if (block.id === blockId) {
        return { ...block, status: "planned" as const };
      }
      return block;
    });

    if (target.sourceTaskId) {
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
      .filter((block) => block.blockType === "break" && block.startTimeIso === previousFocusEnd)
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
        block.sourceTaskId === focusBlock.sourceTaskId ? { ...block, label } : block,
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
   * Merges today's pieces into today's bundle and re-plans it (keeping finished work and the running timer).
   * Later days in the 7-day window are parked in `pending` so their bundles (and recurring items) are not
   * created before the day is opened. Pieces of calendars in `replacedCalendarKeys` replace earlier ones.
   */
  async importCalendarEvents(
    todayIso: string,
    pieces: ImportInput[],
    replacedCalendarKeys: string[],
    plannerWindow: PlannerWindowInput,
  ): Promise<{ result: PlannerResult; todayCount: number }> {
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
    const result = generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
    return { result, todayCount: bundle.fixedEvents.filter(isImportedEvent).length };
  },

  /**
   * Applies the pieces parked for `dateIso` by an earlier import, once. Regenerates only when the day
   * already has a timeline; an empty timeline is generated by bootstrap anyway.
   */
  async applyPendingImport(dateIso: string, plannerWindow: PlannerWindowInput): Promise<{ applied: boolean }> {
    const record = readCalendarImportRecord();
    const pieces = record.pending[dateIso];
    if (!pieces) return { applied: false };

    const bundle = loadOrCreateDayBundle(dateIso);
    const hadTimeline = bundle.timeline.length > 0;
    mergeImportedIntoBundle(bundle, pieces, new Set(pieces.map((piece) => piece.calendarKey)));
    delete record.pending[dateIso];
    writeCalendarImportRecord(record);
    if (hadTimeline) {
      generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
    } else {
      writeDayBundle(bundle);
    }
    return { applied: true };
  },

  /** Drops every imported event from today, forgets deleted ones and pending days, then re-plans today. */
  async removeImportedEvents(todayIso: string, plannerWindow: PlannerWindowInput): Promise<PlannerResult> {
    const bundle = loadOrCreateDayBundle(todayIso);
    for (const event of bundle.fixedEvents.filter(isImportedEvent)) {
      stripTimelineBlocksForEvent(bundle, event.id);
    }
    bundle.fixedEvents = bundle.fixedEvents.filter((event) => !isImportedEvent(event));
    bundle.dismissedImportIds = [];
    const record = readCalendarImportRecord();
    writeCalendarImportRecord({ ...record, pending: {}, lastImportedAt: null });
    return generateAndPersist(bundle, parsePlannerWindow(plannerWindow));
  },

  /** Reads without creating the day's bundle. */
  async countImportedEvents(dateIso: string): Promise<number> {
    return readDayBundleRaw(dateIso)?.fixedEvents.filter(isImportedEvent).length ?? 0;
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

export type { CalendarImportRecord, DayBundle, PlannerWindowInput };
