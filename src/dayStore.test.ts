import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportInput } from "./calendarImport/types";
import { dayStore } from "./dayStore";

class MemoryStorage {
  private items = new Map<string, string>();
  getItem(key: string): string | null { return this.items.get(key) ?? null; }
  setItem(key: string, value: string): void { this.items.set(key, value); }
  removeItem(key: string): void { this.items.delete(key); }
  clear(): void { this.items.clear(); }
}

const storage = new MemoryStorage();
(globalThis as unknown as { window: { localStorage: MemoryStorage } }).window = { localStorage: storage };

const DAY = "2026-11-28";
const WINDOW = { dayStartTimeHhmm: "07:00", dayEndTimeHhmm: "19:00" };

async function planWithTasks(): Promise<void> {
  await dayStore.replaceTasks(DAY, [
    { title: "Write report", estimatedPomodoros: 1 },
    { title: "Review PR", estimatedPomodoros: 1 },
  ]);
  await dayStore.generatePlan(DAY, WINDOW);
}

async function focusBlocksFor(title: string) {
  const { blocks } = await dayStore.getTimeline(DAY);
  return blocks.filter((b) => b.blockType === "focus" && b.label === title);
}

describe("dayStore.regenerateTimeline", () => {
  beforeEach(() => storage.clear());

  it("keeps a completed task completed and does not plan it again", async () => {
    await planWithTasks();
    const [reportBlock] = await focusBlocksFor("Write report");
    await dayStore.markBlockCompleted(DAY, reportBlock!.id);

    await dayStore.regenerateTimeline(DAY, WINDOW);

    const { tasks } = await dayStore.getTasks(DAY);
    expect(tasks.find((t) => t.title === "Write report")?.status).toBe("completed");
    const reportBlocks = await focusBlocksFor("Write report");
    expect(reportBlocks.map((b) => b.status)).toEqual(["completed"]);
  });

  it("keeps the running timer and its block", async () => {
    await planWithTasks();
    const [reviewBlock] = await focusBlocksFor("Review PR");
    await dayStore.upsertTimerSession(DAY, {
      activeBlockId: reviewBlock!.id,
      state: "running",
      startedAt: "2026-11-28T15:00:00.000Z",
      elapsedSeconds: 300,
    });

    await dayStore.regenerateTimeline(DAY, WINDOW);

    const { session } = await dayStore.getTimerSession(DAY);
    expect(session).toMatchObject({ activeBlockId: reviewBlock!.id, state: "running", elapsedSeconds: 300 });
    const reviewBlocks = await focusBlocksFor("Review PR");
    expect(reviewBlocks.map((b) => b.id)).toEqual([reviewBlock!.id]);
  });

  it("keeps a completed recurring item completed and does not plan it again", async () => {
    await dayStore.generatePlan(DAY, WINDOW);
    const { recurring } = await dayStore.getRecurring(DAY);
    const recurringTask = recurring.find((r) => r.kind !== "calendar_event")!;
    const [recurringBlock] = await focusBlocksFor(recurringTask.titleSnapshot);
    await dayStore.markBlockCompleted(DAY, recurringBlock!.id);

    await dayStore.regenerateTimeline(DAY, WINDOW);

    const after = await dayStore.getRecurring(DAY);
    expect(after.recurring.find((r) => r.id === recurringTask.id)?.isCompleted).toBe(true);
    const blocks = await focusBlocksFor(recurringTask.titleSnapshot);
    expect(blocks.every((b) => b.status === "completed")).toBe(true);
  });

  it("does not plan new sessions on top of kept blocks", async () => {
    await planWithTasks();
    const [reportBlock] = await focusBlocksFor("Write report");
    await dayStore.markBlockCompleted(DAY, reportBlock!.id);

    await dayStore.regenerateTimeline(DAY, WINDOW);

    const { blocks } = await dayStore.getTimeline(DAY);
    const kept = blocks.find((b) => b.id === reportBlock!.id)!;
    const keptStart = new Date(kept.startTimeIso).getTime();
    const keptEnd = new Date(kept.endTimeIso).getTime();
    const clashes = blocks.filter(
      (b) => b.id !== kept.id
        && b.status === "planned"
        && b.blockType === "focus"
        && new Date(b.startTimeIso).getTime() < keptEnd
        && new Date(b.endTimeIso).getTime() > keptStart,
    );
    expect(clashes).toEqual([]);
  });
});

function hhmm(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

async function focusStartsFor(title: string): Promise<string[]> {
  return (await focusBlocksFor(title)).map((b) => hhmm(b.startTimeIso)).sort();
}

describe("dayStore keeps tasks where they were placed (#7)", () => {
  beforeEach(() => storage.clear());

  async function placeTaskAt(title: string, startHhmm: string, estimatedPomodoros = 1): Promise<void> {
    const { ok } = await dayStore.appendTaskWithPreferredStart(DAY, { title, estimatedPomodoros }, startHhmm, WINDOW);
    expect(ok).toBe(true);
  }

  it("places all of a multi-pomodoro task's sessions together at the chosen slot", async () => {
    await dayStore.generatePlan(DAY, WINDOW);
    await placeTaskAt("Deep work", "15:00", 3);
    expect(await focusStartsFor("Deep work")).toEqual(["15:00", "15:30", "16:00"]);
  });

  it("does not move a task when an unrelated event is added", async () => {
    await dayStore.generatePlan(DAY, WINDOW);
    await placeTaskAt("Task A", "15:00");

    await dayStore.appendFixedEventAndGeneratePlan(
      DAY,
      { title: "Meeting", startTimeIso: `${DAY}T10:00:00`, endTimeIso: `${DAY}T11:00:00` },
      WINDOW,
    );

    const { tasks } = await dayStore.getTasks(DAY);
    expect(tasks.map((t) => t.title)).toEqual(["Task A"]);
    expect(await focusStartsFor("Task A")).toEqual(["15:00"]);
  });

  it("moves a task just past an event added on top of it", async () => {
    await dayStore.generatePlan(DAY, WINDOW);
    await placeTaskAt("Task A", "15:00");

    await dayStore.appendFixedEventAndGeneratePlan(
      DAY,
      { title: "Meeting", startTimeIso: `${DAY}T15:00:00`, endTimeIso: `${DAY}T16:00:00` },
      WINDOW,
    );

    expect(await focusStartsFor("Task A")).toEqual(["16:00"]);
  });

  it("keeps one-off tasks and events in place when a recurring template is deleted", async () => {
    await dayStore.generatePlan(DAY, WINDOW);
    await placeTaskAt("Task A", "15:00");
    await dayStore.appendFixedEventAndGeneratePlan(
      DAY,
      { title: "Meeting", startTimeIso: `${DAY}T10:00:00`, endTimeIso: `${DAY}T11:00:00` },
      WINDOW,
    );
    const { recurring } = await dayStore.getRecurring(DAY);
    const recurringTask = recurring.find((r) => r.kind !== "calendar_event")!;

    await dayStore.deleteRecurringTemplate(DAY, recurringTask.recurringTemplateId);

    const [{ tasks }, { events }, { blocks }] = await Promise.all([
      dayStore.getTasks(DAY),
      dayStore.getEvents(DAY),
      dayStore.getTimeline(DAY),
    ]);
    expect(tasks.map((t) => t.title)).toEqual(["Task A"]);
    expect(events.map((e) => e.title)).toEqual(["Meeting"]);
    expect(blocks.some((b) => b.blockType === "fixed_event" && b.label === "Meeting")).toBe(true);
    expect(blocks.some((b) => b.label === recurringTask.titleSnapshot)).toBe(false);
    expect(await focusStartsFor("Task A")).toEqual(["15:00"]);
  });

  it("does not move other tasks when one task is removed", async () => {
    await dayStore.generatePlan(DAY, WINDOW);
    await placeTaskAt("Task A", "15:00");
    await placeTaskAt("Task B", "09:00");
    const { tasks } = await dayStore.getTasks(DAY);

    await dayStore.removeTaskById(DAY, tasks.find((t) => t.title === "Task B")!.id, WINDOW);

    expect(await focusStartsFor("Task A")).toEqual(["15:00"]);
  });

  it("grows a task from where it sits when a pomodoro is added", async () => {
    await dayStore.generatePlan(DAY, WINDOW);
    await placeTaskAt("Task A", "15:00");
    const { tasks } = await dayStore.getTasks(DAY);

    await dayStore.adjustTaskEstimatedPomodoros(DAY, tasks[0]!.id, 1, WINDOW);

    expect(await focusStartsFor("Task A")).toEqual(["15:00", "15:30"]);
  });

  it("repacks tasks into the earliest free time on an explicit regenerate", async () => {
    await placeTaskAt("Task A", "15:00");

    await dayStore.regenerateTimeline(DAY, WINDOW);

    const [start] = await focusStartsFor("Task A");
    expect(start! < "15:00").toBe(true);
  });
});

describe("dayStore storage behaviour", () => {
  beforeEach(() => storage.clear());

  it("seeds day boundary defaults and the four recurring templates on first run", async () => {
    expect(await dayStore.getDayBoundaryDefaults()).toEqual({ dayStartTimeHhmm: "07:00", dayEndTimeHhmm: "19:00" });
    const { recurring } = await dayStore.getRecurring(DAY);
    expect(recurring.map((r) => r.titleSnapshot)).toEqual(["Inbox zero", "Read technical post", "Exercise", "Lunch"]);
    expect(recurring.find((r) => r.titleSnapshot === "Lunch")?.kind).toBe("calendar_event");
  });

  it("replaceTasks clears sourceTaskId from existing timeline blocks", async () => {
    await planWithTasks();
    const { tasks } = await dayStore.getTasks(DAY);
    const oldIds = new Set(tasks.map((t) => t.id));

    await dayStore.replaceTasks(DAY, [{ title: "Fresh", estimatedPomodoros: 1 }]);

    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.some((b) => b.sourceTaskId && oldIds.has(b.sourceTaskId))).toBe(false);
  });

  it("replaceEvents drops duplicates by title, start and end", async () => {
    const meeting = { title: "Standup", startTimeIso: `${DAY}T09:00:00`, endTimeIso: `${DAY}T09:30:00` };
    await dayStore.replaceEvents(DAY, [meeting, { ...meeting, title: "  Standup " }, { ...meeting, endTimeIso: `${DAY}T10:00:00` }]);
    const { events } = await dayStore.getEvents(DAY);
    expect(events).toHaveLength(2);
  });

  it("generatePlan keeps completed blocks and only replaces planned ones", async () => {
    await planWithTasks();
    const [reportBlock] = await focusBlocksFor("Write report");
    await dayStore.markBlockCompleted(DAY, reportBlock!.id);
    const before = await dayStore.getTimeline(DAY);
    const plannedBefore = new Set(before.blocks.filter((b) => b.status === "planned").map((b) => b.id));

    await dayStore.generatePlan(DAY, WINDOW);

    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.find((b) => b.id === reportBlock!.id)?.status).toBe("completed");
    expect(blocks.filter((b) => plannedBefore.has(b.id))).toEqual([]);
  });

  it("resetAndGenerate clears task statuses, recurring completions and the timer", async () => {
    await planWithTasks();
    const [reportBlock] = await focusBlocksFor("Write report");
    await dayStore.markBlockCompleted(DAY, reportBlock!.id);
    const { recurring } = await dayStore.getRecurring(DAY);
    await dayStore.setRecurringCompletion(DAY, recurring[0]!.id, true);
    await dayStore.upsertTimerSession(DAY, { activeBlockId: reportBlock!.id, state: "running", elapsedSeconds: 60 });

    await dayStore.resetAndGenerate(DAY, WINDOW);

    const [{ tasks }, after, { session }, { blocks }] = await Promise.all([
      dayStore.getTasks(DAY),
      dayStore.getRecurring(DAY),
      dayStore.getTimerSession(DAY),
      dayStore.getTimeline(DAY),
    ]);
    expect(tasks.every((t) => t.status === "pending")).toBe(true);
    expect(after.recurring.every((r) => !r.isCompleted)).toBe(true);
    expect(session).toMatchObject({ activeBlockId: null, state: "idle", elapsedSeconds: 0 });
    expect(blocks.every((b) => b.status === "planned")).toBe(true);
  });

  it("clearDay empties the day and re-materializes recurring from active templates", async () => {
    await planWithTasks();
    await dayStore.appendFixedEventAndGeneratePlan(
      DAY,
      { title: "Meeting", startTimeIso: `${DAY}T10:00:00`, endTimeIso: `${DAY}T11:00:00` },
      WINDOW,
    );
    const { recurring } = await dayStore.getRecurring(DAY);
    await dayStore.setRecurringCompletion(DAY, recurring[0]!.id, true);

    const cleared = await dayStore.clearDay(DAY);

    expect(cleared.tasks).toEqual([]);
    expect(cleared.events).toEqual([]);
    expect(cleared.timeline).toEqual([]);
    expect(cleared.recurring.map((r) => r.titleSnapshot)).toEqual(recurring.map((r) => r.titleSnapshot));
    expect(cleared.recurring.every((r) => !r.isCompleted)).toBe(true);
  });

  it("markBlockCompleted completes the block and its source task", async () => {
    await planWithTasks();
    const [reviewBlock] = await focusBlocksFor("Review PR");

    await dayStore.markBlockCompleted(DAY, reviewBlock!.id);

    const [{ tasks }, { blocks }] = await Promise.all([dayStore.getTasks(DAY), dayStore.getTimeline(DAY)]);
    expect(blocks.find((b) => b.id === reviewBlock!.id)?.status).toBe("completed");
    expect(tasks.find((t) => t.title === "Review PR")?.status).toBe("completed");
  });
});

const NEXT_DAY = "2026-11-29";

function piece(dateIso: string, startHhmm: string, endHhmm: string, overrides: Partial<ImportInput> = {}): ImportInput {
  return {
    calendarKey: "work",
    externalId: `uid-${dateIso}-${startHhmm}|${dateIso}`,
    dateIso,
    title: `Meeting ${startHhmm}`,
    startTimeIso: new Date(`${dateIso}T${startHhmm}:00`).toISOString(),
    endTimeIso: new Date(`${dateIso}T${endHhmm}:00`).toISOString(),
    ...overrides,
  };
}

const STANDUP = piece(DAY, "10:00", "10:30", { externalId: "standup|1", title: "Standup" });
const TOMORROW_SYNC = piece(NEXT_DAY, "14:00", "15:00", { externalId: "sync|1", title: "Sync" });

async function importPieces(pieces: ImportInput[], replaced: string[] = ["work"]) {
  return dayStore.importCalendarEvents(DAY, pieces, replaced, WINDOW);
}

async function importedEvents(dateIso = DAY) {
  const { events } = await dayStore.getEvents(dateIso);
  return events.filter((e) => e.source === "import");
}

describe("dayStore calendar import", () => {
  beforeEach(() => {
    storage.clear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${DAY}T06:00:00`));
  });
  afterEach(() => vi.useRealTimers());

  it("importCalendarEvents puts today's pieces on the timeline as fixed_event blocks", async () => {
    const { todayCount } = await importPieces([STANDUP, TOMORROW_SYNC]);

    expect(todayCount).toBe(1);
    const [event] = await importedEvents();
    expect(event).toMatchObject({ title: "Standup", source: "import", calendarKey: "work", externalId: "standup|1" });
    const { blocks } = await dayStore.getTimeline(DAY);
    const eventBlocks = blocks.filter((b) => b.blockType === "fixed_event" && b.sourceEventId === event!.id);
    expect(eventBlocks).toHaveLength(1);
    expect(eventBlocks[0]).toMatchObject({ startTimeIso: STANDUP.startTimeIso, endTimeIso: STANDUP.endTimeIso });
    expect(await dayStore.countImportedEvents(DAY)).toBe(1);
    expect((await dayStore.getCalendarImportRecord()).lastImportedAt).not.toBeNull();
  });

  it("importCalendarEvents parks later days in pending instead of creating their bundles", async () => {
    await importPieces([STANDUP, TOMORROW_SYNC]);

    expect(storage.getItem(`pomDay.day.${NEXT_DAY}`)).toBeNull();
    const { pending } = await dayStore.getCalendarImportRecord();
    expect(pending).toEqual({ [NEXT_DAY]: [TOMORROW_SYNC] });
  });

  it("importCalendarEvents only replaces the pending pieces of re-imported calendars", async () => {
    const personal = piece(NEXT_DAY, "18:00", "18:30", { calendarKey: "personal", externalId: "gym|1" });
    await importPieces([TOMORROW_SYNC, personal], ["work", "personal"]);
    const moved = { ...TOMORROW_SYNC, startTimeIso: piece(NEXT_DAY, "16:00", "17:00").startTimeIso, endTimeIso: piece(NEXT_DAY, "16:00", "17:00").endTimeIso };

    await importPieces([moved], ["work"]);

    const { pending } = await dayStore.getCalendarImportRecord();
    expect(pending[NEXT_DAY]).toEqual([personal, moved]);
  });

  it("importCalendarEvents drops a stale pending entry for today", async () => {
    vi.setSystemTime(new Date(`2026-11-27T06:00:00`));
    await dayStore.importCalendarEvents("2026-11-27", [STANDUP], ["work"], WINDOW);
    vi.setSystemTime(new Date(`${DAY}T06:00:00`));
    expect((await dayStore.getCalendarImportRecord()).pending[DAY]).toEqual([STANDUP]);

    const retitled = { ...STANDUP, title: "Standup (moved)" };
    await importPieces([retitled]);

    expect((await dayStore.getCalendarImportRecord()).pending).toEqual({});
    expect(await dayStore.applyPendingImport(DAY, WINDOW)).toEqual({ applied: false });
    expect((await importedEvents()).map((e) => e.title)).toEqual(["Standup (moved)"]);
  });

  it("re-import updates in place and keeps the fixed event id", async () => {
    await importPieces([STANDUP]);
    const [before] = await importedEvents();
    const later = piece(DAY, "11:00", "11:30");

    await importPieces([{ ...STANDUP, title: "Standup v2", startTimeIso: later.startTimeIso, endTimeIso: later.endTimeIso }]);

    const after = await importedEvents();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: before!.id, title: "Standup v2", startTimeIso: later.startTimeIso });
    const { blocks } = await dayStore.getTimeline(DAY);
    const eventBlocks = blocks.filter((b) => b.sourceEventId === before!.id);
    expect(eventBlocks.map((b) => b.startTimeIso)).toEqual([later.startTimeIso]);
  });

  it("re-import removes events no longer in a replaced calendar but leaves other calendars alone", async () => {
    const gym = piece(DAY, "17:00", "17:30", { calendarKey: "personal", externalId: "gym|1" });
    await importPieces([STANDUP, gym], ["work", "personal"]);
    const standupId = (await importedEvents()).find((e) => e.externalId === "standup|1")!.id;

    await importPieces([], ["work"]);

    expect((await importedEvents()).map((e) => e.externalId)).toEqual(["gym|1"]);
    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.some((b) => b.sourceEventId === standupId)).toBe(false);
  });

  it("re-import keeps completed pomodoros and the active timer block", async () => {
    await planWithTasks();
    const [reportBlock] = await focusBlocksFor("Write report");
    const [reviewBlock] = await focusBlocksFor("Review PR");
    await dayStore.markBlockCompleted(DAY, reportBlock!.id);
    await dayStore.upsertTimerSession(DAY, { activeBlockId: reviewBlock!.id, state: "running", elapsedSeconds: 120 });
    const startIso = [reportBlock!, reviewBlock!].map((b) => b.startTimeIso).sort()[0]!;
    const endIso = [reportBlock!, reviewBlock!].map((b) => b.endTimeIso).sort().at(-1)!;

    await importPieces([{ ...STANDUP, startTimeIso: startIso, endTimeIso: endIso }]);

    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.find((b) => b.id === reportBlock!.id)?.status).toBe("completed");
    expect(blocks.find((b) => b.id === reviewBlock!.id)).toBeDefined();
    const { session } = await dayStore.getTimerSession(DAY);
    expect(session).toMatchObject({ activeBlockId: reviewBlock!.id, state: "running", elapsedSeconds: 120 });
  });

  it("applyPendingImport adds the day's imported events once and clears its pending entry", async () => {
    await importPieces([STANDUP, TOMORROW_SYNC]);
    vi.setSystemTime(new Date(`${NEXT_DAY}T06:00:00`));

    expect(await dayStore.applyPendingImport(NEXT_DAY, WINDOW)).toEqual({ applied: true });
    expect(await dayStore.applyPendingImport(NEXT_DAY, WINDOW)).toEqual({ applied: false });

    const events = await importedEvents(NEXT_DAY);
    expect(events.map((e) => e.title)).toEqual(["Sync"]);
    expect((await dayStore.getCalendarImportRecord()).pending).toEqual({});
  });

  it("applyPendingImport regenerates a day that already has a timeline", async () => {
    await importPieces([TOMORROW_SYNC]);
    vi.setSystemTime(new Date(`${NEXT_DAY}T06:00:00`));
    await dayStore.generatePlan(NEXT_DAY, WINDOW);

    await dayStore.applyPendingImport(NEXT_DAY, WINDOW);

    const [event] = await importedEvents(NEXT_DAY);
    const { blocks } = await dayStore.getTimeline(NEXT_DAY);
    expect(blocks.some((b) => b.blockType === "fixed_event" && b.sourceEventId === event!.id)).toBe(true);
  });

  it("getCalendarImportRecord prunes pending days that are already past", async () => {
    await importPieces([TOMORROW_SYNC]);
    vi.setSystemTime(new Date("2026-11-30T06:00:00"));

    expect((await dayStore.getCalendarImportRecord()).pending).toEqual({});
  });

  it("deleting an imported event keeps it gone after re-import", async () => {
    await importPieces([STANDUP]);
    const [event] = await importedEvents();

    expect((await dayStore.removeFixedEventById(DAY, event!.id, WINDOW)).ok).toBe(true);
    const { todayCount } = await importPieces([STANDUP]);

    expect(todayCount).toBe(0);
    expect(await importedEvents()).toEqual([]);
  });

  it("removeImportedEvents clears imports, dismissals and pending, so the next import brings the event back", async () => {
    await dayStore.appendFixedEventAndGeneratePlan(
      DAY,
      { title: "Dentist", startTimeIso: `${DAY}T16:00:00`, endTimeIso: `${DAY}T17:00:00` },
      WINDOW,
    );
    const lunchTalk = piece(DAY, "13:00", "14:00", { externalId: "talk|1" });
    await importPieces([STANDUP, lunchTalk, TOMORROW_SYNC]);
    const dismissed = (await importedEvents()).find((e) => e.externalId === "talk|1")!;
    await dayStore.removeFixedEventById(DAY, dismissed.id, WINDOW);

    await dayStore.removeImportedEvents(DAY, WINDOW);

    const { events } = await dayStore.getEvents(DAY);
    expect(events.map((e) => e.title)).toEqual(["Dentist"]);
    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.filter((b) => b.blockType === "fixed_event").map((b) => b.label)).toEqual(["Dentist"]);
    const record = await dayStore.getCalendarImportRecord();
    expect(record.pending).toEqual({});
    expect(record.lastImportedAt).toBeNull();

    await importPieces([lunchTalk]);
    expect((await importedEvents()).map((e) => e.externalId)).toEqual(["talk|1"]);
  });

  it("clearDay keeps imported events and removes manual ones", async () => {
    await dayStore.appendFixedEventAndGeneratePlan(
      DAY,
      { title: "Dentist", startTimeIso: `${DAY}T16:00:00`, endTimeIso: `${DAY}T17:00:00` },
      WINDOW,
    );
    await importPieces([STANDUP]);

    const cleared = await dayStore.clearDay(DAY);

    expect(cleared.events.map((e) => e.title)).toEqual(["Standup"]);
    expect((await importedEvents()).map((e) => e.title)).toEqual(["Standup"]);
  });

  it("imported events cannot be moved, renamed or made recurring", async () => {
    await importPieces([STANDUP]);
    const [event] = await importedEvents();
    const { blocks } = await dayStore.getTimeline(DAY);
    const block = blocks.find((b) => b.sourceEventId === event!.id)!;
    const later = piece(DAY, "11:00", "11:30");

    expect(
      await dayStore.updateTimelineEvent(DAY, block.id, { label: "Renamed", startTimeIso: later.startTimeIso, endTimeIso: later.endTimeIso }),
    ).toEqual({ ok: false });
    expect(await dayStore.promoteFixedEventToRecurringTemplate(DAY, event!.id, WINDOW)).toEqual({ ok: false });
    expect(await importedEvents()).toEqual([event]);
  });

  it("getCalendarImportRecord defaults includeFree to true", async () => {
    expect(await dayStore.getCalendarImportRecord()).toEqual({
      calendarPicks: {},
      includeFree: true,
      ownerEmail: null,
      lastImportedAt: null,
      pending: {},
    });
  });

  it("saveCalendarImportPrefs remembers picks, includeFree and the owner email", async () => {
    await importPieces([TOMORROW_SYNC]);

    await dayStore.saveCalendarImportPrefs({ calendarPicks: { work: true, holidays: false }, includeFree: false, ownerEmail: "me@example.com" });

    expect(await dayStore.getCalendarImportRecord()).toMatchObject({
      calendarPicks: { work: true, holidays: false },
      includeFree: false,
      ownerEmail: "me@example.com",
      pending: { [NEXT_DAY]: [TOMORROW_SYNC] },
    });
  });
});
