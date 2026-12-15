process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import type { ScheduleBlock } from "../types";
import {
  buildCalendarItems,
  conflictingItemIds,
  countTimelineConflicts,
  findTimelineConflicts,
  pointerToStartMs,
  slotOffersAddTask,
} from "./calendar";

const DAY = "2026-11-28";

function block(id: string, blockType: ScheduleBlock["blockType"], start: string, end: string, label = id): ScheduleBlock {
  return {
    id,
    dayPlanId: "day-1",
    sourceTaskId: blockType === "focus" ? `task-${id}` : null,
    sourceDailyRecurringId: null,
    sourceEventId: blockType === "fixed_event" ? `event-${id}` : null,
    blockType,
    label,
    startTimeIso: new Date(`${DAY}T${start}:00`).toISOString(),
    endTimeIso: new Date(`${DAY}T${end}:00`).toISOString(),
    sequenceIndex: 0,
    status: "planned",
  };
}

/** A 25-minute focus block plus its 5-minute break. */
function session(id: string, start: string, focusEnd: string, breakEnd: string): ScheduleBlock[] {
  return [block(id, "focus", start, focusEnd), block(`${id}-break`, "break", focusEnd, breakEnd)];
}

describe("buildCalendarItems lanes", () => {
  it("keeps a lone focus session full width", () => {
    const items = buildCalendarItems([...session("a", "09:00", "09:25", "09:30"), block("meet", "fixed_event", "10:00", "11:00")]);
    expect(items.map((item) => item.laneCount)).toEqual([1, 1]);
  });

  it("puts a focus session and an overlapping event side by side", () => {
    const items = buildCalendarItems([...session("a", "10:00", "10:25", "10:30"), block("meet", "fixed_event", "10:00", "11:00")]);
    const byId = new Map(items.map((item) => [item.id, item]));
    expect(byId.get("a")?.laneCount).toBe(2);
    expect(byId.get("meet")?.laneCount).toBe(2);
    expect(byId.get("a")?.laneIndex).not.toBe(byId.get("meet")?.laneIndex);
  });

  it("still splits overlapping events into lanes", () => {
    const items = buildCalendarItems([
      block("m1", "fixed_event", "10:00", "11:00"),
      block("m2", "recurring_event", "10:30", "11:30"),
    ]);
    expect(items.map((item) => [item.laneIndex, item.laneCount])).toEqual([[0, 2], [1, 2]]);
  });

  it("treats a session ending exactly when an event starts as not overlapping", () => {
    const items = buildCalendarItems([...session("a", "09:30", "09:55", "10:00"), block("meet", "fixed_event", "10:00", "11:00")]);
    expect(items.every((item) => item.laneCount === 1)).toBe(true);
  });
});

describe("findTimelineConflicts / countTimelineConflicts", () => {
  it("finds nothing on a clean timeline", () => {
    const items = buildCalendarItems([...session("a", "09:00", "09:25", "09:30"), block("meet", "fixed_event", "10:00", "11:00")]);
    expect(findTimelineConflicts(items)).toEqual([]);
    expect(countTimelineConflicts(items)).toBe(0);
  });

  it("names the focus session and the event it overlaps", () => {
    const items = buildCalendarItems([...session("a", "10:15", "10:40", "10:45"), block("meet", "fixed_event", "10:00", "11:00")]);
    const conflicts = findTimelineConflicts(items);
    expect(conflicts.map(({ item, other }) => [item.id, other?.id])).toEqual([["a", "meet"]]);
    expect(conflictingItemIds(conflicts)).toEqual(new Set(["a", "meet"]));
  });

  it("counts a focus session's break as part of it", () => {
    const items = buildCalendarItems([...session("a", "09:35", "10:00", "10:05"), block("meet", "fixed_event", "10:00", "11:00")]);
    expect(countTimelineConflicts(items)).toBe(1);
  });

  it("flags overlapping focus sessions", () => {
    const items = buildCalendarItems([...session("a", "09:00", "09:25", "09:30"), ...session("b", "09:15", "09:40", "09:45")]);
    expect(findTimelineConflicts(items).map(({ item, other }) => [item.id, other?.id])).toEqual([["a", "b"]]);
  });

  it("allows events to overlap each other", () => {
    const items = buildCalendarItems([
      block("m1", "fixed_event", "10:00", "11:00"),
      block("m2", "fixed_event", "10:30", "11:30"),
    ]);
    expect(countTimelineConflicts(items)).toBe(0);
  });

  it("flags an item whose end is not after its start", () => {
    const items = buildCalendarItems([block("broken", "fixed_event", "10:00", "10:00")]);
    const conflicts = findTimelineConflicts(items);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ item: { id: "broken" }, other: null });
  });
});

describe("pointerToStartMs", () => {
  const bounds = { startHour: 7, endHour: 19, totalMinutes: 720 };
  const gridRect = { top: 100, height: 1200 };

  it("pointerToStartMs maps the grid height to local time, rounded to 5 minutes", () => {
    // 605px of 1200px over 07:00-19:00 is 13:03, which rounds to 13:05.
    expect(pointerToStartMs(100 + 605, gridRect, bounds, DAY)).toBe(new Date(`${DAY}T13:05:00`).getTime());
  });

  it("pointerToStartMs returns null above and below the grid", () => {
    expect(pointerToStartMs(99, gridRect, bounds, DAY)).toBeNull();
    expect(pointerToStartMs(100 + 1201, gridRect, bounds, DAY)).toBeNull();
  });
});

describe("slotOffersAddTask", () => {
  it("offers Add task on slots that start before the day end", () => {
    expect(slotOffersAddTask(18 * 60 + 30, "19:00")).toBe(true);
  });

  it("does not offer Add task on slots at or after the day end, where nothing could be placed", () => {
    expect(slotOffersAddTask(19 * 60, "19:00")).toBe(false);
    expect(slotOffersAddTask(19 * 60 + 30, "19:00")).toBe(false);
  });
});

describe("buildCalendarItems focus and break pairing", () => {
  const withSource = (b: ScheduleBlock, sourceTaskId: string): ScheduleBlock => ({ ...b, sourceTaskId });

  it("pairs each focus block with its own task's break when two pomodoros start together", () => {
    const blocks = [
      withSource(block("a", "focus", "09:00", "09:25"), "task-a"),
      withSource(block("b", "focus", "09:00", "09:25"), "task-b"),
      withSource(block("a-break", "break", "09:25", "09:30"), "task-a"),
      withSource(block("b-break", "break", "09:25", "09:30"), "task-b"),
    ];
    const items = buildCalendarItems(blocks);
    expect(items.map((item) => [item.id, item.breakBlock?.id])).toEqual([
      ["a", "a-break"],
      ["b", "b-break"],
    ]);
  });

  it("finds the break when an event starting at the focus end sorts ahead of it, so the clash shows", () => {
    const blocks = [
      withSource(block("a", "focus", "09:00", "09:25"), "task-a"),
      block("meet", "fixed_event", "09:25", "10:00"),
      withSource(block("a-break", "break", "09:25", "09:30"), "task-a"),
    ];
    const items = buildCalendarItems(blocks);
    expect(items.find((item) => item.id === "a")?.breakBlock?.id).toBe("a-break");
    expect(countTimelineConflicts(items)).toBe(1);
  });

  it("still adopts an adjacent break with no source", () => {
    const items = buildCalendarItems(session("a", "09:00", "09:25", "09:30"));
    expect(items[0].breakBlock?.id).toBe("a-break");
  });

  it("does not take another task's break", () => {
    const blocks = [
      withSource(block("a", "focus", "09:00", "09:25"), "task-a"),
      withSource(block("b-break", "break", "09:25", "09:30"), "task-b"),
    ];
    expect(buildCalendarItems(blocks)[0].breakBlock).toBeUndefined();
  });
});
