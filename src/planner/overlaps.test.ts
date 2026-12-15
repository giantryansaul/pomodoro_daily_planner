process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import type { ScheduleBlock } from "../types";
import { buildCalendarItems, findTimelineConflicts } from "./calendar";
import { overlappingTasks } from "./overlaps";

const DAY = "2026-11-28";
const iso = (hhmm: string) => new Date(`${DAY}T${hhmm}:00`).toISOString();
const ms = (hhmm: string) => new Date(iso(hhmm)).getTime();

function block(fields: Partial<ScheduleBlock> & Pick<ScheduleBlock, "id" | "blockType">, start: string, end: string): ScheduleBlock {
  return {
    dayPlanId: "day-1",
    sourceTaskId: null,
    sourceDailyRecurringId: null,
    sourceEventId: null,
    label: fields.id,
    startTimeIso: iso(start),
    endTimeIso: iso(end),
    sequenceIndex: 0,
    status: "planned",
    ...fields,
  };
}

function plus(hhmm: string, minutes: number): string {
  const [hours, mins] = hhmm.split(":").map(Number);
  const total = hours * 60 + mins + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** A pomodoro of one-off task `task`, with its break. */
function pomodoro(id: string, task: string, start: string, extra: Partial<ScheduleBlock> = {}): ScheduleBlock[] {
  const source = { sourceTaskId: task, ...extra };
  return [
    block({ id, blockType: "focus", label: task, ...source }, start, plus(start, 25)),
    block({ id: `${id}-break`, blockType: "break", label: "Break", ...source }, plus(start, 25), plus(start, 30)),
  ];
}

const recurring = (id: string, start: string) =>
  pomodoro(id, id, start, { sourceTaskId: null, sourceDailyRecurringId: `daily-${id}` });

const meeting = (id: string, start: string, end: string) => block({ id, blockType: "fixed_event", sourceEventId: id }, start, end);

function overlapsAt(now: string, timeline: ScheduleBlock[], dayEnd = "19:00") {
  return overlappingTasks({
    conflicts: findTimelineConflicts(buildCalendarItems(timeline)),
    timeline,
    nowMs: ms(now),
    dayEndMs: ms(dayEnd),
  });
}

describe("overlappingTasks", () => {
  it("is empty when nothing overlaps", () => {
    expect(overlapsAt("08:00", [...pomodoro("a", "Report", "09:00"), meeting("Standup", "09:30", "10:00")])).toEqual([]);
  });

  it("offers to move a task past the event it overlaps, or take it off the calendar", () => {
    const [report, ...rest] = overlapsAt("08:00", [...pomodoro("a", "Report", "09:00"), meeting("Review", "09:00", "10:00")]);
    expect(rest).toEqual([]);
    expect(report).toMatchObject({
      label: "Report",
      itemId: "a",
      overlapsWith: ["Review"],
      moves: [{ blockId: "a", startTimeIso: iso("10:00") }],
      removableTaskId: "Report",
    });
  });

  it("lists each task once, naming everything it overlaps", () => {
    const overlaps = overlapsAt("06:00", [
      ...recurring("Inbox zero", "07:00"),
      ...pomodoro("n", "new", "07:15"),
      ...recurring("Read post", "07:30"),
    ]);
    expect(overlaps.map((o) => [o.label, o.overlapsWith])).toEqual([
      ["Inbox zero", ["new"]],
      ["new", ["Inbox zero", "Read post"]],
      ["Read post", ["new"]],
    ]);
    expect(overlaps[1].moves).toEqual([{ blockId: "n", startTimeIso: iso("08:00") }]);
  });

  it("can move a recurring task but not remove it, because it would be laid out again", () => {
    const [inbox] = overlapsAt("06:00", [...recurring("Inbox zero", "07:00"), ...pomodoro("n", "new", "07:15")]);
    expect(inbox.removableTaskId).toBeNull();
    expect(inbox.moves).toEqual([{ blockId: "Inbox zero", startTimeIso: iso("07:45") }]);
  });

  it("moves only the pomodoros that overlap, and skips time that is already taken", () => {
    const [report] = overlapsAt("08:00", [
      ...pomodoro("a", "Report", "09:00"),
      ...pomodoro("b", "Report", "09:30"),
      ...pomodoro("c", "Report", "10:30"),
      meeting("Review", "09:00", "10:00"),
    ]);
    expect(report.moves).toEqual([
      { blockId: "a", startTimeIso: iso("10:00") },
      { blockId: "b", startTimeIso: iso("11:00") },
    ]);
  });

  it("does not move a task into time that has already passed", () => {
    const [report] = overlapsAt("13:02", [...pomodoro("a", "Report", "09:00"), meeting("Review", "09:00", "10:00")]);
    expect(report.moves).toEqual([{ blockId: "a", startTimeIso: iso("13:05") }]);
  });

  it("falls back to the first gap after the overlap once nothing is left of the day", () => {
    const [report] = overlapsAt("21:40", [...pomodoro("a", "Report", "09:00"), meeting("Review", "09:00", "10:00")]);
    expect(report.moves).toEqual([{ blockId: "a", startTimeIso: iso("10:00") }]);
  });

  it("offers no move when the rest of the day is full", () => {
    const [report] = overlapsAt("08:00", [...pomodoro("a", "Report", "18:00"), meeting("Review", "18:00", "19:00")]);
    expect(report.moves).toEqual([]);
    expect(report.removableTaskId).toBe("Report");
  });

  it("leaves completed pomodoros where they are", () => {
    const [report] = overlapsAt("08:00", [
      ...pomodoro("a", "Report", "09:00", { status: "completed" }),
      meeting("Review", "09:00", "10:00"),
    ]);
    expect(report).toMatchObject({ moves: [], removableTaskId: null });
  });

  it("separates two pomodoros of the same task that overlap each other", () => {
    const overlaps = overlapsAt("08:00", [...pomodoro("a", "Report", "09:00"), ...pomodoro("b", "Report", "09:15")]);
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0].overlapsWith).toEqual([]);
    expect(overlaps[0].moves).toEqual([{ blockId: "b", startTimeIso: iso("09:30") }]);
  });
});
