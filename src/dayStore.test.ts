import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportInput } from "./calendarImport/types";
import { type DayBundle, dayStore } from "./dayStore";
import type { ScheduleBlock } from "./types";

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

/** Local wall time on `DAY`, e.g. `2026-11-28T09:00:00`. */
function at(hhmm: string): string {
  return `${DAY}T${hhmm}:00`;
}

function isoAt(hhmm: string): string {
  return new Date(at(hhmm)).toISOString();
}

function hhmm(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Adds a task to the list and places it on the calendar at `startHhmm`. */
async function addAndPlace(
  title: string,
  estimatedPomodoros = 1,
  startHhmm = "09:00",
  dayEndTimeHhmm = WINDOW.dayEndTimeHhmm,
): Promise<string> {
  const { ok, taskId } = await dayStore.addTask(DAY, { title, estimatedPomodoros });
  expect(ok).toBe(true);
  await dayStore.placeTask(DAY, taskId!, at(startHhmm), dayEndTimeHhmm);
  return taskId!;
}

async function planWithTasks(): Promise<void> {
  await addAndPlace("Write report");
  await addAndPlace("Review PR");
}

async function focusBlocksFor(title: string) {
  const { blocks } = await dayStore.getTimeline(DAY);
  return blocks.filter((b) => b.blockType === "focus" && b.label === title);
}

async function focusStartsFor(title: string): Promise<string[]> {
  return (await focusBlocksFor(title)).map((b) => hhmm(b.startTimeIso)).sort();
}

async function blocksOfTask(taskId: string): Promise<ScheduleBlock[]> {
  const { blocks } = await dayStore.getTimeline(DAY);
  return blocks.filter((b) => b.sourceTaskId === taskId);
}

/** Replaces the seeded recurring templates with none, so a test controls the whole day. */
function withoutRecurringTemplates(): void {
  storage.setItem("pomDay.recurringTemplates", "[]");
}

describe("dayStore task placement", () => {
  beforeEach(() => storage.clear());

  it("addTask puts a new task at the bottom, off the calendar", async () => {
    await addAndPlace("Placed first");
    const { ok, taskId } = await dayStore.addTask(DAY, { title: "  Write report ", estimatedPomodoros: 2 });

    expect(ok).toBe(true);
    const { tasks } = await dayStore.getTasks(DAY);
    expect(tasks.map((t) => t.title)).toEqual(["Placed first", "Write report"]);
    expect(tasks[1]).toMatchObject({ id: taskId, estimatedPomodoros: 2, status: "pending" });
    expect(tasks[1]!.priorityRank).toBeGreaterThan(tasks[0]!.priorityRank);
    expect(await blocksOfTask(taskId!)).toEqual([]);
    expect(await dayStore.addTask(DAY, { title: "   " })).toEqual({ ok: false });
  });

  it("placeTask follows the spill rule", async () => {
    await dayStore.appendFixedEvent(DAY, { title: "Meeting", startTimeIso: at("09:30"), endTimeIso: at("10:30") });

    await addAndPlace("Deep work", 3, "09:00");

    expect(await focusStartsFor("Deep work")).toEqual(["09:00", "10:30", "11:00"]);
  });

  it("placeTask places only the remaining pomodoros", async () => {
    const { taskId } = await dayStore.addTask(DAY, { title: "Deep work", estimatedPomodoros: 3 });

    const first = await dayStore.placeTask(DAY, taskId!, at("09:00"), "10:00");
    expect(first).toEqual({ ok: true, placedCount: 2, unplacedCount: 1 });

    const second = await dayStore.placeTask(DAY, taskId!, at("09:00"), "19:00");
    expect(second).toEqual({ ok: true, placedCount: 1, unplacedCount: 0 });
    expect(await focusStartsFor("Deep work")).toEqual(["09:00", "09:30", "10:00"]);
  });

  it("placeTask gives each pomodoro a break that carries the task id", async () => {
    const taskId = await addAndPlace("Deep work", 2);

    const blocks = await blocksOfTask(taskId);
    expect(blocks.map((b) => [b.blockType, hhmm(b.startTimeIso), b.label])).toEqual([
      ["focus", "09:00", "Deep work"],
      ["break", "09:25", "Break"],
      ["focus", "09:30", "Deep work"],
      ["break", "09:55", "Break"],
    ]);
  });

  it("placeTask refuses a completed task", async () => {
    const { taskId } = await dayStore.addTask(DAY, { title: "Done already", estimatedPomodoros: 1 });
    await dayStore.setTaskCompletion(DAY, taskId!, true);

    expect(await dayStore.placeTask(DAY, taskId!, at("09:00"), "19:00")).toMatchObject({ ok: false });
    expect(await blocksOfTask(taskId!)).toEqual([]);
  });

  it("unplaceTask keeps completed pomodoros and removes planned ones with their breaks", async () => {
    const taskId = await addAndPlace("Deep work", 3);
    const [firstFocus, firstBreak] = await blocksOfTask(taskId);
    await dayStore.markBlockCompleted(DAY, firstFocus!.id);

    expect(await dayStore.unplaceTask(DAY, taskId)).toEqual({ ok: true });

    const left = await blocksOfTask(taskId);
    expect(left.map((b) => b.id)).toEqual([firstFocus!.id, firstBreak!.id]);
    expect(left[0]!.status).toBe("completed");
    const { tasks } = await dayStore.getTasks(DAY);
    expect(tasks.map((t) => t.id)).toEqual([taskId]);
  });

  it("moveFocusSessions moves each pomodoro with its own break, even into a place another one is leaving", async () => {
    const taskId = await addAndPlace("Report", 2, "09:00");
    const [first, second] = (await focusBlocksFor("Report")).sort((a, b) => a.startTimeIso.localeCompare(b.startTimeIso));
    const moves = [
      { blockId: first.id, startTimeIso: isoAt("09:30") },
      { blockId: second.id, startTimeIso: isoAt("11:00") },
    ];
    expect(await dayStore.moveFocusSessions(DAY, moves)).toEqual({ ok: true });
    const spans = (await blocksOfTask(taskId)).map((b) => `${b.blockType} ${hhmm(b.startTimeIso)}-${hhmm(b.endTimeIso)}`).sort();
    expect(spans).toEqual(["break 09:55-10:00", "break 11:25-11:30", "focus 09:30-09:55", "focus 11:00-11:25"]);
    expect((await focusBlocksFor("Report")).map((b) => b.id).sort()).toEqual([first.id, second.id].sort());
  });

  it("moveFocusSessions changes nothing when a pomodoro is gone or a time is invalid", async () => {
    await addAndPlace("Report", 1, "09:00");
    const [focus] = await focusBlocksFor("Report");
    const good = { blockId: focus.id, startTimeIso: isoAt("11:00") };
    expect(await dayStore.moveFocusSessions(DAY, [good, { blockId: "gone", startTimeIso: isoAt("12:00") }])).toEqual({ ok: false });
    expect(await dayStore.moveFocusSessions(DAY, [{ blockId: focus.id, startTimeIso: "later" }])).toEqual({ ok: false });
    expect(await focusStartsFor("Report")).toEqual(["09:00"]);
  });

  it("unplaceTask resets the timer when it was on a removed pomodoro", async () => {
    const taskId = await addAndPlace("Deep work", 1);
    const [focus] = await blocksOfTask(taskId);
    await dayStore.upsertTimerSession(DAY, { activeBlockId: focus!.id, state: "running", elapsedSeconds: 90 });

    await dayStore.unplaceTask(DAY, taskId);

    const { session } = await dayStore.getTimerSession(DAY);
    expect(session).toMatchObject({ activeBlockId: null, state: "idle", elapsedSeconds: 0 });
    expect(await blocksOfTask(taskId)).toEqual([]);
  });

  it("adding an event over a placed task leaves the task where it is", async () => {
    await addAndPlace("Deep work", 2, "15:00");

    await dayStore.appendFixedEvent(DAY, { title: "Meeting", startTimeIso: at("15:00"), endTimeIso: at("16:00") });

    expect(await focusStartsFor("Deep work")).toEqual(["15:00", "15:30"]);
    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.some((b) => b.blockType === "fixed_event" && b.label === "Meeting")).toBe(true);
  });

  it("removing a task removes its breaks too", async () => {
    const taskId = await addAndPlace("Deep work", 2);
    const taskBlockIds = new Set((await blocksOfTask(taskId)).map((b) => b.id));
    expect(taskBlockIds.size).toBe(4);

    await dayStore.removeTaskById(DAY, taskId);

    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.filter((b) => taskBlockIds.has(b.id))).toEqual([]);
  });

  it("changing the day end does not move anything", async () => {
    await planWithTasks();
    const before = await dayStore.getTimeline(DAY);

    await dayStore.setDayBoundaryDefaults({ dayStartTimeHhmm: "07:00", dayEndTimeHhmm: "09:00" });
    await dayStore.syncDay(DAY);

    expect((await dayStore.getTimeline(DAY)).blocks).toEqual(before.blocks);
  });

  it("completing or reverting a break never changes its task's status", async () => {
    const taskId = await addAndPlace("Deep work", 1);
    const [focus, brk] = await blocksOfTask(taskId);
    const status = async () => (await dayStore.getTasks(DAY)).tasks.find((t) => t.id === taskId)?.status;

    await dayStore.markBlockCompleted(DAY, brk!.id);
    expect(await status()).toBe("pending");

    await dayStore.markBlockCompleted(DAY, focus!.id);
    expect(await status()).toBe("completed");
    await dayStore.revertBlockCompletion(DAY, brk!.id);
    expect(await status()).toBe("completed");
  });

  it("reverting a pomodoro makes the break after it unfinished again, and no other break", async () => {
    const taskId = await addAndPlace("Deep work", 2);
    const [focus1, brk1, focus2, brk2] = await blocksOfTask(taskId);
    for (const block of [focus1, brk1, focus2, brk2]) await dayStore.markBlockCompleted(DAY, block!.id);

    await dayStore.revertBlockCompletion(DAY, focus1!.id);

    expect((await blocksOfTask(taskId)).map((b) => b.status)).toEqual(["planned", "planned", "completed", "completed"]);
  });

  it("renaming a task pomodoro relabels its focus blocks and leaves breaks as Break", async () => {
    const taskId = await addAndPlace("Deep work", 2);
    const [focus] = await blocksOfTask(taskId);

    await dayStore.updateFocusSession(DAY, focus!.id, {
      label: "Deeper work",
      startTimeIso: focus!.startTimeIso,
      focusEndTimeIso: focus!.endTimeIso,
      breakEndTimeIso: isoAt("09:30"),
    });

    const blocks = await blocksOfTask(taskId);
    expect(blocks.filter((b) => b.blockType === "focus").map((b) => b.label)).toEqual(["Deeper work", "Deeper work"]);
    expect(blocks.filter((b) => b.blockType === "break").map((b) => b.label)).toEqual(["Break", "Break"]);
  });
});

describe("dayStore syncTimeline", () => {
  beforeEach(() => storage.clear());

  it("syncTimeline adopts legacy breaks", async () => {
    const dayPlanId = "day-legacy";
    const block = (overrides: Partial<ScheduleBlock>): ScheduleBlock => ({
      id: "block",
      dayPlanId,
      sourceTaskId: null,
      sourceDailyRecurringId: null,
      sourceEventId: null,
      blockType: "focus",
      label: "Old task",
      startTimeIso: isoAt("09:00"),
      endTimeIso: isoAt("09:25"),
      sequenceIndex: 0,
      status: "planned",
      ...overrides,
    });
    const legacy: DayBundle = {
      id: dayPlanId,
      dateIso: DAY,
      tasks: [{ id: "task-old", dayPlanId, title: "Old task", notes: null, priorityRank: 1, estimatedPomodoros: 1, status: "pending" }],
      fixedEvents: [],
      dailyRecurring: [],
      timeline: [
        block({ id: "focus-old", sourceTaskId: "task-old" }),
        block({ id: "break-old", blockType: "break", label: "Break", startTimeIso: isoAt("09:25"), endTimeIso: isoAt("09:30") }),
      ],
      timerSession: {
        id: "timer-old", dayPlanId, activeBlockId: null, state: "idle", startedAt: null, pausedAt: null, elapsedSeconds: 0,
      },
      createdAt: isoAt("06:00"),
      updatedAt: isoAt("06:00"),
    };
    storage.setItem(`pomDay.day.${DAY}`, JSON.stringify(legacy));

    await dayStore.syncDay(DAY);

    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.find((b) => b.id === "break-old")?.sourceTaskId).toBe("task-old");
    expect(blocks.find((b) => b.id === "focus-old")?.startTimeIso).toBe(isoAt("09:00"));

    await dayStore.removeTaskById(DAY, "task-old");

    const after = await dayStore.getTimeline(DAY);
    expect(after.blocks.some((b) => b.id === "break-old" || b.id === "focus-old")).toBe(false);
  });

  it("syncTimeline keeps completed pomodoros whose recurring item is gone, and drops planned ones", async () => {
    withoutRecurringTemplates();
    const dayPlanId = "day-legacy";
    const block = (overrides: Partial<ScheduleBlock>): ScheduleBlock => ({
      id: "block",
      dayPlanId,
      sourceTaskId: null,
      sourceDailyRecurringId: "recurring-gone",
      sourceEventId: null,
      blockType: "focus",
      label: "Old habit",
      startTimeIso: isoAt("08:00"),
      endTimeIso: isoAt("08:25"),
      sequenceIndex: 0,
      status: "completed",
      ...overrides,
    });
    const legacy: DayBundle = {
      id: dayPlanId,
      dateIso: DAY,
      tasks: [],
      fixedEvents: [],
      dailyRecurring: [],
      timeline: [
        block({ id: "done-focus" }),
        block({ id: "done-break", blockType: "break", label: "Break", startTimeIso: isoAt("08:25"), endTimeIso: isoAt("08:30") }),
        block({ id: "planned-focus", status: "planned", startTimeIso: isoAt("08:30"), endTimeIso: isoAt("08:55") }),
        block({
          id: "planned-break", blockType: "break", label: "Break", status: "planned", startTimeIso: isoAt("08:55"), endTimeIso: isoAt("09:00"),
        }),
      ],
      timerSession: {
        id: "timer-old", dayPlanId, activeBlockId: null, state: "idle", startedAt: null, pausedAt: null, elapsedSeconds: 0,
      },
      createdAt: isoAt("06:00"),
      updatedAt: isoAt("06:00"),
    };
    storage.setItem(`pomDay.day.${DAY}`, JSON.stringify(legacy));

    await dayStore.syncDay(DAY);

    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.map((b) => b.id).sort()).toEqual(["done-break", "done-focus"]);
  });

  it("deleting a recurring template still takes its completed pomodoros off today's calendar", async () => {
    withoutRecurringTemplates();
    await dayStore.createRecurringTemplateForDay(DAY, { title: "Stretch", startTimeHhmm: "08:00", kind: "task", estimatedPomodoros: 2 });
    const { recurring } = await dayStore.getRecurring(DAY);
    const item = recurring.find((r) => r.titleSnapshot === "Stretch")!;
    const [first] = await focusBlocksFor("Stretch");
    await dayStore.markBlockCompleted(DAY, first.id);

    await dayStore.deleteRecurringTemplate(DAY, item.recurringTemplateId);

    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.some((b) => b.sourceDailyRecurringId === item.id)).toBe(false);
  });

  it("a recurring task is laid out at its time once, sliding past events", async () => {
    withoutRecurringTemplates();
    await dayStore.appendFixedEvent(DAY, { title: "event", startTimeIso: at("08:00"), endTimeIso: at("09:00") });

    const created = await dayStore.createRecurringTemplateForDay(DAY, {
      title: "Read technical post",
      startTimeHhmm: "07:30",
      kind: "task",
      estimatedPomodoros: 4,
    });

    expect(created.ok).toBe(true);
    const laidOut = ["07:30", "09:00", "09:30", "10:00"];
    expect(await focusStartsFor("Read technical post")).toEqual(laidOut);

    await addAndPlace("Deep work", 1, "09:00");
    await dayStore.appendFixedEvent(DAY, { title: "Late meeting", startTimeIso: at("09:00"), endTimeIso: at("10:00") });

    expect(await focusStartsFor("Deep work")).toEqual(["10:30"]);
    expect(await focusStartsFor("Read technical post")).toEqual(laidOut);
  });

  it("a recurring task slides past a recurring calendar event", async () => {
    withoutRecurringTemplates();
    await dayStore.createRecurringTemplateForDay(DAY, {
      title: "Lunch",
      startTimeHhmm: "08:00",
      endTimeHhmm: "09:00",
      kind: "calendar_event",
    });

    await dayStore.createRecurringTemplateForDay(DAY, {
      title: "Read technical post",
      startTimeHhmm: "07:30",
      kind: "task",
      estimatedPomodoros: 4,
    });

    expect(await focusStartsFor("Read technical post")).toEqual(["07:30", "09:00", "09:30", "10:00"]);
    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.filter((b) => b.blockType === "recurring_event").map((b) => [b.label, hhmm(b.startTimeIso)])).toEqual([
      ["Lunch", "08:00"],
    ]);
  });

  it("fixed events keep exactly one block each, which follows the event", async () => {
    await dayStore.appendFixedEvent(DAY, { title: "Meeting", startTimeIso: at("10:00"), endTimeIso: at("11:00") });
    const { events } = await dayStore.getEvents(DAY);

    await dayStore.syncDay(DAY);
    await dayStore.syncDay(DAY);

    const { blocks } = await dayStore.getTimeline(DAY);
    const eventBlocks = blocks.filter((b) => b.sourceEventId === events[0]!.id);
    expect(eventBlocks.map((b) => [b.blockType, b.label, hhmm(b.startTimeIso), hhmm(b.endTimeIso)])).toEqual([
      ["fixed_event", "Meeting", "10:00", "11:00"],
    ]);

    await dayStore.removeFixedEventById(DAY, events[0]!.id);
    expect((await dayStore.getTimeline(DAY)).blocks.some((b) => b.blockType === "fixed_event")).toBe(false);
  });

  it("resetDay sends tasks back to the list and lays recurring tasks out at their time again", async () => {
    const taskId = await addAndPlace("Write report");
    const { recurring } = await dayStore.getRecurring(DAY);
    const inbox = recurring.find((r) => r.titleSnapshot === "Inbox zero")!;
    const [inboxFocus] = (await dayStore.getTimeline(DAY)).blocks.filter(
      (b) => b.sourceDailyRecurringId === inbox.id && b.blockType === "focus",
    );
    expect(hhmm(inboxFocus!.startTimeIso)).toBe("07:00");
    await dayStore.updateFocusSession(DAY, inboxFocus!.id, {
      label: "Inbox zero",
      startTimeIso: isoAt("14:00"),
      focusEndTimeIso: isoAt("14:25"),
      breakEndTimeIso: isoAt("14:30"),
    });
    const [taskFocus] = await blocksOfTask(taskId);
    await dayStore.markBlockCompleted(DAY, taskFocus!.id);
    await dayStore.setRecurringCompletion(DAY, recurring[1]!.id, true);
    await dayStore.upsertTimerSession(DAY, { activeBlockId: taskFocus!.id, state: "running", elapsedSeconds: 60 });

    await dayStore.resetDay(DAY);

    const [{ tasks }, after, { session }, { blocks }] = await Promise.all([
      dayStore.getTasks(DAY),
      dayStore.getRecurring(DAY),
      dayStore.getTimerSession(DAY),
      dayStore.getTimeline(DAY),
    ]);
    expect(tasks.map((t) => [t.id, t.status])).toEqual([[taskId, "pending"]]);
    expect(blocks.some((b) => b.sourceTaskId)).toBe(false);
    expect(after.recurring.every((r) => !r.isCompleted)).toBe(true);
    expect(session).toMatchObject({ activeBlockId: null, state: "idle", elapsedSeconds: 0 });
    expect(blocks.every((b) => b.status === "planned")).toBe(true);
    expect(await focusStartsFor("Inbox zero")).toEqual(["07:00"]);
  });
});

describe("dayStore keeps tasks where they were placed (#7)", () => {
  beforeEach(() => storage.clear());

  async function placeTaskAt(title: string, startHhmm: string, estimatedPomodoros = 1): Promise<void> {
    const { ok } = await dayStore.appendTaskWithPreferredStart(
      DAY,
      { title, estimatedPomodoros },
      startHhmm,
      WINDOW.dayEndTimeHhmm,
    );
    expect(ok).toBe(true);
  }

  it("places all of a multi-pomodoro task's sessions together at the chosen slot", async () => {
    await placeTaskAt("Deep work", "15:00", 3);
    expect(await focusStartsFor("Deep work")).toEqual(["15:00", "15:30", "16:00"]);
  });

  it("appendTaskWithPreferredStart adds the task to the bottom of the list", async () => {
    await placeTaskAt("Task A", "15:00");
    await placeTaskAt("Task B", "09:00");

    const { tasks } = await dayStore.getTasks(DAY);
    expect(tasks.map((t) => t.title)).toEqual(["Task A", "Task B"]);
  });

  it("does not move a task when an unrelated event is added", async () => {
    await placeTaskAt("Task A", "15:00");

    await dayStore.appendFixedEvent(DAY, { title: "Meeting", startTimeIso: at("10:00"), endTimeIso: at("11:00") });

    const { tasks } = await dayStore.getTasks(DAY);
    expect(tasks.map((t) => t.title)).toEqual(["Task A"]);
    expect(await focusStartsFor("Task A")).toEqual(["15:00"]);
  });

  it("keeps one-off tasks and events in place when a recurring template is deleted", async () => {
    await placeTaskAt("Task A", "15:00");
    await dayStore.appendFixedEvent(DAY, { title: "Meeting", startTimeIso: at("10:00"), endTimeIso: at("11:00") });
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
    expect(blocks.some((b) => b.sourceDailyRecurringId === recurringTask.id)).toBe(false);
    expect(await focusStartsFor("Task A")).toEqual(["15:00"]);
  });

  it("does not move other tasks when one task is removed", async () => {
    await placeTaskAt("Task A", "15:00");
    await placeTaskAt("Task B", "09:00");
    const { tasks } = await dayStore.getTasks(DAY);

    await dayStore.removeTaskById(DAY, tasks.find((t) => t.title === "Task B")!.id);

    expect(await focusStartsFor("Task A")).toEqual(["15:00"]);
  });

  it("adding a pomodoro to a placed task does not move or add blocks", async () => {
    await placeTaskAt("Task A", "15:00");
    const { tasks } = await dayStore.getTasks(DAY);
    const before = await dayStore.getTimeline(DAY);

    await dayStore.adjustTaskEstimatedPomodoros(DAY, tasks[0]!.id, 1);

    expect((await dayStore.getTasks(DAY)).tasks[0]!.estimatedPomodoros).toBe(2);
    expect((await dayStore.getTimeline(DAY)).blocks).toEqual(before.blocks);
  });

  it("making a placed task recurring lays the recurring item out where the task was", async () => {
    await placeTaskAt("Task A", "15:00", 2);
    const { tasks } = await dayStore.getTasks(DAY);

    expect(await dayStore.promoteTaskToRecurringTemplate(DAY, tasks[0]!.id)).toEqual({ ok: true });

    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.some((b) => b.sourceTaskId)).toBe(false);
    expect(await focusStartsFor("Task A")).toEqual(["15:00", "15:30"]);
  });

  it("making a recurring task one-off keeps its pomodoros where they are", async () => {
    const { recurring } = await dayStore.getRecurring(DAY);
    const exercise = recurring.find((r) => r.titleSnapshot === "Exercise")!;
    await dayStore.syncDay(DAY);
    expect(await focusStartsFor("Exercise")).toEqual(["12:00"]);

    expect(await dayStore.demoteRecurringTaskToOneOff(DAY, exercise.id)).toEqual({ ok: true });

    const { tasks } = await dayStore.getTasks(DAY);
    const task = tasks.find((t) => t.title === "Exercise")!;
    const blocks = await blocksOfTask(task.id);
    expect(blocks.map((b) => [b.blockType, hhmm(b.startTimeIso), b.sourceDailyRecurringId])).toEqual([
      ["focus", "12:00", null],
      ["break", "12:25", null],
    ]);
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

  it("clearDay empties the day and puts recurring items back on the calendar", async () => {
    await planWithTasks();
    await dayStore.appendFixedEvent(DAY, { title: "Meeting", startTimeIso: at("10:00"), endTimeIso: at("11:00") });
    const { recurring } = await dayStore.getRecurring(DAY);
    await dayStore.setRecurringCompletion(DAY, recurring[0]!.id, true);

    const cleared = await dayStore.clearDay(DAY);

    expect(cleared.tasks).toEqual([]);
    expect(cleared.events).toEqual([]);
    expect(cleared.timeline.some((b) => b.sourceTaskId || b.blockType === "fixed_event")).toBe(false);
    expect(cleared.recurring.map((r) => r.titleSnapshot)).toEqual(recurring.map((r) => r.titleSnapshot));
    expect(cleared.recurring.every((r) => !r.isCompleted)).toBe(true);
    const recurringIds = new Set(cleared.timeline.map((b) => b.sourceDailyRecurringId));
    expect(cleared.recurring.every((r) => recurringIds.has(r.id))).toBe(true);
    expect((await dayStore.getTimeline(DAY)).blocks).toEqual(cleared.timeline);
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
  return dayStore.importCalendarEvents(DAY, pieces, replaced);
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
    await importPieces([STANDUP, TOMORROW_SYNC]);

    expect(await importedEvents()).toHaveLength(1);
    const [event] = await importedEvents();
    expect(event).toMatchObject({ title: "Standup", source: "import", calendarKey: "work", externalId: "standup|1" });
    const { blocks } = await dayStore.getTimeline(DAY);
    const eventBlocks = blocks.filter((b) => b.blockType === "fixed_event" && b.sourceEventId === event!.id);
    expect(eventBlocks).toHaveLength(1);
    expect(eventBlocks[0]).toMatchObject({ startTimeIso: STANDUP.startTimeIso, endTimeIso: STANDUP.endTimeIso });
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
    await dayStore.importCalendarEvents("2026-11-27", [STANDUP], ["work"]);
    vi.setSystemTime(new Date(`${DAY}T06:00:00`));
    expect((await dayStore.getCalendarImportRecord()).pending[DAY]).toEqual([STANDUP]);

    const retitled = { ...STANDUP, title: "Standup (moved)" };
    await importPieces([retitled]);

    expect((await dayStore.getCalendarImportRecord()).pending).toEqual({});
    expect(await dayStore.applyPendingImport(DAY)).toEqual({ applied: false });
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

  it("importing leaves placed tasks where they are", async () => {
    await addAndPlace("Deep work", 2, "10:00");

    await importPieces([STANDUP]);

    expect(await focusStartsFor("Deep work")).toEqual(["10:00", "10:30"]);
    const [event] = await importedEvents();
    const { blocks } = await dayStore.getTimeline(DAY);
    expect(blocks.some((b) => b.sourceEventId === event!.id)).toBe(true);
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

    expect(await dayStore.applyPendingImport(NEXT_DAY)).toEqual({ applied: true });
    expect(await dayStore.applyPendingImport(NEXT_DAY)).toEqual({ applied: false });

    const events = await importedEvents(NEXT_DAY);
    expect(events.map((e) => e.title)).toEqual(["Sync"]);
    expect((await dayStore.getCalendarImportRecord()).pending).toEqual({});
  });

  it("applyPendingImport puts the events on a day that already has a timeline", async () => {
    await importPieces([TOMORROW_SYNC]);
    vi.setSystemTime(new Date(`${NEXT_DAY}T06:00:00`));
    await dayStore.syncDay(NEXT_DAY);

    await dayStore.applyPendingImport(NEXT_DAY);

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

    expect((await dayStore.removeFixedEventById(DAY, event!.id)).ok).toBe(true);
    await importPieces([STANDUP]);

    expect(await importedEvents()).toEqual([]);
  });

  it("removeImportedEvents clears imports, dismissals and pending, so the next import brings the event back", async () => {
    await dayStore.appendFixedEvent(DAY, { title: "Dentist", startTimeIso: at("16:00"), endTimeIso: at("17:00") });
    const lunchTalk = piece(DAY, "13:00", "14:00", { externalId: "talk|1" });
    await importPieces([STANDUP, lunchTalk, TOMORROW_SYNC]);
    const dismissed = (await importedEvents()).find((e) => e.externalId === "talk|1")!;
    await dayStore.removeFixedEventById(DAY, dismissed.id);

    await dayStore.removeImportedEvents(DAY);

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
    await dayStore.appendFixedEvent(DAY, { title: "Dentist", startTimeIso: at("16:00"), endTimeIso: at("17:00") });
    await importPieces([STANDUP]);

    const cleared = await dayStore.clearDay(DAY);

    expect(cleared.events.map((e) => e.title)).toEqual(["Standup"]);
    expect(cleared.timeline.filter((b) => b.blockType === "fixed_event").map((b) => b.label)).toEqual(["Standup"]);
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
    expect(await dayStore.promoteFixedEventToRecurringTemplate(DAY, event!.id)).toEqual({ ok: false });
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

describe("dayStore completion, estimates and recurring edits move nothing", () => {
  beforeEach(() => storage.clear());

  const statusOf = async (taskId: string) => (await dayStore.getTasks(DAY)).tasks.find((t) => t.id === taskId)?.status;

  it("finishing one pomodoro of three leaves the task pending", async () => {
    const taskId = await addAndPlace("Deep work", 3);
    const [focus] = await blocksOfTask(taskId);

    await dayStore.markBlockCompleted(DAY, focus!.id);

    expect(await statusOf(taskId)).toBe("pending");
  });

  it("finishing the last pomodoro completes the task", async () => {
    const taskId = await addAndPlace("Deep work", 2);
    const focus = (await blocksOfTask(taskId)).filter((b) => b.blockType === "focus");

    await dayStore.markBlockCompleted(DAY, focus[0]!.id);
    await dayStore.markBlockCompleted(DAY, focus[1]!.id);

    expect(await statusOf(taskId)).toBe("completed");
  });

  it("undoing a pomodoro makes the task pending again", async () => {
    const taskId = await addAndPlace("Deep work", 1);
    const [focus] = await blocksOfTask(taskId);
    await dayStore.markBlockCompleted(DAY, focus!.id);

    await dayStore.revertBlockCompletion(DAY, focus!.id);

    expect(await statusOf(taskId)).toBe("pending");
  });

  it("increment adds an unplaced pomodoro and changes no block", async () => {
    const taskId = await addAndPlace("Deep work", 2);
    const before = JSON.stringify((await dayStore.getTimeline(DAY)).blocks);

    expect(await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, 1)).toEqual({ ok: true });

    expect(JSON.stringify((await dayStore.getTimeline(DAY)).blocks)).toBe(before);
    expect((await dayStore.getTasks(DAY)).tasks[0]!.estimatedPomodoros).toBe(3);
  });

  it("decrement takes away an unplaced pomodoro first", async () => {
    const taskId = await addAndPlace("Deep work", 3, "09:00", "10:00");
    expect((await blocksOfTask(taskId)).filter((b) => b.blockType === "focus")).toHaveLength(2);
    const before = JSON.stringify((await dayStore.getTimeline(DAY)).blocks);

    expect(await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, -1)).toEqual({ ok: true });

    expect((await dayStore.getTasks(DAY)).tasks[0]!.estimatedPomodoros).toBe(2);
    expect(JSON.stringify((await dayStore.getTimeline(DAY)).blocks)).toBe(before);
  });

  it("decrement removes the latest planned pomodoro when all are placed", async () => {
    const taskId = await addAndPlace("Deep work", 3);
    const blocks = await blocksOfTask(taskId);

    await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, -1);

    const left = await blocksOfTask(taskId);
    expect(left.map((b) => b.id)).toEqual(blocks.slice(0, 4).map((b) => b.id));
    expect((await dayStore.getTasks(DAY)).tasks[0]!.estimatedPomodoros).toBe(2);
  });

  it("decrement resets the timer on the removed pomodoro", async () => {
    const taskId = await addAndPlace("Deep work", 2);
    const focus = (await blocksOfTask(taskId)).filter((b) => b.blockType === "focus");
    await dayStore.upsertTimerSession(DAY, { activeBlockId: focus[1]!.id, state: "running", elapsedSeconds: 30 });

    await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, -1);

    const { session } = await dayStore.getTimerSession(DAY);
    expect(session).toMatchObject({ activeBlockId: null, state: "idle", elapsedSeconds: 0 });
  });

  it("decrement never goes below the completed count", async () => {
    const taskId = await addAndPlace("Deep work", 3);
    const focus = (await blocksOfTask(taskId)).filter((b) => b.blockType === "focus");
    await dayStore.markBlockCompleted(DAY, focus[0]!.id);
    await dayStore.markBlockCompleted(DAY, focus[1]!.id);

    expect(await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, -1)).toEqual({ ok: true });
    const before = JSON.stringify((await dayStore.getTimeline(DAY)).blocks);
    expect(await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, -1)).toEqual({ ok: false });

    expect((await dayStore.getTasks(DAY)).tasks[0]!.estimatedPomodoros).toBe(2);
    expect(JSON.stringify((await dayStore.getTimeline(DAY)).blocks)).toBe(before);
    expect(await statusOf(taskId)).toBe("completed");
  });

  it("raising the estimate of a finished task makes it pending again without moving blocks", async () => {
    const taskId = await addAndPlace("Deep work", 2);
    const focus = (await blocksOfTask(taskId)).filter((b) => b.blockType === "focus");
    await dayStore.markBlockCompleted(DAY, focus[0]!.id);
    await dayStore.markBlockCompleted(DAY, focus[1]!.id);
    expect(await statusOf(taskId)).toBe("completed");
    const before = JSON.stringify((await dayStore.getTimeline(DAY)).blocks);

    await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, 1);

    expect(await statusOf(taskId)).toBe("pending");
    expect(JSON.stringify((await dayStore.getTimeline(DAY)).blocks)).toBe(before);
  });

  it("raising the estimate keeps a task ticked off by hand with no pomodoros completed", async () => {
    const { taskId } = await dayStore.addTask(DAY, { title: "Ticked", estimatedPomodoros: 1 });
    await dayStore.setTaskCompletion(DAY, taskId!, true);

    await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId!, 1);

    expect(await statusOf(taskId!)).toBe("completed");
  });

  it("lowering the estimate keeps a task ticked off by hand completed", async () => {
    // Estimate 3 with 1 of 3 on the calendar: +1 adds unplaced pomodoros and places nothing.
    const taskId = await addAndPlace("Ticked", 1);
    await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, 1);
    await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, 1);
    expect((await blocksOfTask(taskId)).filter((b) => b.blockType === "focus")).toHaveLength(1);
    await dayStore.setTaskCompletion(DAY, taskId, true);

    await dayStore.adjustTaskEstimatedPomodoros(DAY, taskId, -1);

    expect(await statusOf(taskId)).toBe("completed");
    const { tasks } = await dayStore.getTasks(DAY);
    expect(tasks.find((t) => t.id === taskId)?.estimatedPomodoros).toBe(2);
  });

  it("a recurring +1 adds a pomodoro straight after its last one, past an event", async () => {
    await dayStore.syncDay(DAY);
    const { recurring } = await dayStore.getRecurring(DAY);
    const exercise = recurring.find((r) => r.titleSnapshot === "Exercise")!;
    expect(await focusStartsFor("Exercise")).toEqual(["12:00"]);

    await dayStore.updateRecurring(DAY, [{ id: exercise.id, isCompleted: false, estimatedPomodoros: 2 }]);

    expect(await focusStartsFor("Exercise")).toEqual(["12:00", "13:00"]);

    await dayStore.updateRecurring(DAY, [{ id: exercise.id, isCompleted: false, estimatedPomodoros: 1 }]);

    expect(await focusStartsFor("Exercise")).toEqual(["12:00"]);
  });

  it("changing a recurring time keeps completed pomodoros", async () => {
    await dayStore.syncDay(DAY);
    const { recurring } = await dayStore.getRecurring(DAY);
    const exercise = recurring.find((r) => r.titleSnapshot === "Exercise")!;
    const [focus] = await focusBlocksFor("Exercise");
    await dayStore.markBlockCompleted(DAY, focus!.id);

    await dayStore.updateRecurring(DAY, [{ id: exercise.id, isCompleted: true, startTimeHhmm: "15:00" }]);

    const after = await focusBlocksFor("Exercise");
    expect(after.map((b) => [b.id, b.status, hhmm(b.startTimeIso)])).toEqual([[focus!.id, "completed", "12:00"]]);
  });

  it("changing a recurring time lays its planned pomodoros out at the new time", async () => {
    await dayStore.syncDay(DAY);
    const { recurring } = await dayStore.getRecurring(DAY);
    const exercise = recurring.find((r) => r.titleSnapshot === "Exercise")!;

    await dayStore.updateRecurring(DAY, [{ id: exercise.id, isCompleted: false, startTimeHhmm: "15:00" }]);

    expect(await focusStartsFor("Exercise")).toEqual(["15:00"]);
  });

  it("moving a pomodoro takes only its own break when another task's pomodoro ends at the same time", async () => {
    const a = await addAndPlace("Task A", 1, "09:00");
    const b = await addAndPlace("Task B", 1, "09:00");
    const [aFocus, aBreak] = await blocksOfTask(a);
    const [bFocus] = await blocksOfTask(b);
    // Drag B's pomodoro onto A's, so both end at 09:25 with their breaks starting together.
    await dayStore.updateFocusSession(DAY, bFocus!.id, {
      label: "Task B",
      startTimeIso: aFocus!.startTimeIso,
      focusEndTimeIso: aFocus!.endTimeIso,
      breakEndTimeIso: aBreak!.endTimeIso,
    });

    await dayStore.updateFocusSession(DAY, bFocus!.id, {
      label: "Task B",
      startTimeIso: aFocus!.startTimeIso,
      focusEndTimeIso: aFocus!.endTimeIso,
      breakEndTimeIso: isoAt("09:40"),
    });

    expect((await blocksOfTask(a)).find((x) => x.blockType === "break")).toEqual(aBreak);
    const bBreak = (await blocksOfTask(b)).find((x) => x.blockType === "break")!;
    expect(hhmm(bBreak.endTimeIso)).toBe("09:40");
  });
});
