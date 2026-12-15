import { describe, expect, it } from "vitest";
import type { ScheduleBlock } from "../types";
import { firstTaskWithRoom, focusBlockCountsByTaskId, placementLabel, taskPlacementStatus } from "./taskPlacement";
import type { TaskInput } from "./types";

function block(over: Partial<ScheduleBlock>): ScheduleBlock {
  return {
    id: "b",
    dayPlanId: "d",
    sourceTaskId: "t1",
    sourceDailyRecurringId: null,
    sourceEventId: null,
    blockType: "focus",
    label: "x",
    startTimeIso: "2026-01-01T09:00:00",
    endTimeIso: "2026-01-01T09:25:00",
    sequenceIndex: 0,
    status: "planned",
    ...over,
  };
}

describe("taskPlacement", () => {
  it("not placed when no pomodoro is on the calendar", () => {
    const status = taskPlacementStatus({ estimatedPomodoros: 2, status: "pending" }, 0);
    expect(status).toEqual({ state: "not_placed", placed: 0, total: 2 });
    expect(placementLabel(status)).toBe("Not on calendar");
  });

  it('partial shows "2 of 3 on calendar"', () => {
    const status = taskPlacementStatus({ estimatedPomodoros: 3 }, 2);
    expect(status.state).toBe("partial");
    expect(placementLabel(status)).toBe("2 of 3 on calendar");
  });

  it("placed and completed have no label", () => {
    expect(placementLabel(taskPlacementStatus({ estimatedPomodoros: 2 }, 2))).toBeNull();
    const done = taskPlacementStatus({ estimatedPomodoros: 2, status: "completed" }, 0);
    expect(done.state).toBe("completed");
    expect(placementLabel(done)).toBeNull();
  });

  it("estimate missing counts as 1", () => {
    expect(taskPlacementStatus({}, 0)).toEqual({ state: "not_placed", placed: 0, total: 1 });
    expect(taskPlacementStatus({ estimatedPomodoros: null }, 5)).toEqual({ state: "placed", placed: 1, total: 1 });
  });

  it("focusBlockCountsByTaskId ignores breaks and recurring blocks", () => {
    const counts = focusBlockCountsByTaskId([
      block({ id: "1" }),
      block({ id: "2", status: "completed" }),
      block({ id: "3", blockType: "break" }),
      block({ id: "4", sourceDailyRecurringId: "r1" }),
      block({ id: "5", sourceTaskId: null }),
      block({ id: "6", sourceTaskId: "t2" }),
    ]);
    expect(counts.get("t1")).toBe(2);
    expect(counts.get("t2")).toBe(1);
    expect(counts.size).toBe(2);
  });

  it("firstTaskWithRoom picks the first unplaced or partial task in list order", () => {
    const tasks: TaskInput[] = [
      { clientId: "a", serverId: "a", title: "A", estimatedPomodoros: 1 },
      { clientId: "b", serverId: "b", title: "B", estimatedPomodoros: 1, status: "completed" },
      { clientId: "c", serverId: "c", title: "C", estimatedPomodoros: 3 },
      { clientId: "d", serverId: "d", title: "D", estimatedPomodoros: 1 },
    ];
    const counts = new Map([["a", 1], ["c", 2]]);
    expect(firstTaskWithRoom(tasks, counts)?.serverId).toBe("c");
    expect(firstTaskWithRoom(tasks, new Map([["a", 1], ["c", 3]]))?.serverId).toBe("d");
    expect(firstTaskWithRoom([tasks[0]], counts)).toBeNull();
  });
});
