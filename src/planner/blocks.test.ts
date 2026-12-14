import { describe, expect, it } from "vitest";
import type { ScheduleBlock } from "../types";
import { calendarDeleteActionLabel, showsBackToList } from "./blocks";

function block(patch: Partial<ScheduleBlock>): ScheduleBlock {
  return {
    id: "b1",
    dayPlanId: "day-1",
    sourceTaskId: null,
    sourceDailyRecurringId: null,
    sourceEventId: null,
    blockType: "focus",
    label: "Write",
    startTimeIso: "2026-12-13T17:00:00.000Z",
    endTimeIso: "2026-12-13T17:25:00.000Z",
    sequenceIndex: 0,
    status: "planned",
    ...patch,
  };
}

describe("showsBackToList", () => {
  it("shows on a planned pomodoro of a one-off task", () => {
    expect(showsBackToList(block({ sourceTaskId: "t1" }))).toBe(true);
  });

  it("hides on a completed pomodoro, where Back to list would do nothing", () => {
    expect(showsBackToList(block({ sourceTaskId: "t1", status: "completed" }))).toBe(false);
  });

  it("hides on recurring pomodoros, events and breaks", () => {
    expect(showsBackToList(block({ sourceDailyRecurringId: "r1" }))).toBe(false);
    expect(showsBackToList(block({ blockType: "fixed_event", sourceEventId: "e1" }))).toBe(false);
    expect(showsBackToList(block({ blockType: "break", sourceTaskId: "t1" }))).toBe(false);
  });
});

describe("calendarDeleteActionLabel", () => {
  it("says Delete task on a task's pomodoro, since the trash deletes the whole task", () => {
    expect(calendarDeleteActionLabel(block({ sourceTaskId: "t1" }))).toBe("Delete task");
  });

  it("keeps Remove from calendar on events", () => {
    expect(calendarDeleteActionLabel(block({ blockType: "fixed_event", sourceEventId: "e1" }))).toBe("Remove from calendar");
    expect(calendarDeleteActionLabel(block({ blockType: "recurring_event", sourceDailyRecurringId: "r1" }))).toBe("Remove from calendar");
  });
});
