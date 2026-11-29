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
