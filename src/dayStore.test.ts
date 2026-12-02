import { beforeEach, describe, expect, it } from "vitest";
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
