process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import type { ScheduleBlock } from "../types";
import { clampResizeEndIso, itemSpanMinutes, movedStartIso, previewTimeRange } from "./calendarItemLayout";
import { isoAtPlannerDayTime } from "./time";
import type { CalendarItem } from "./types";

const t = (hhmm: string) => isoAtPlannerDayTime(hhmm);

function item(start: string, end: string): CalendarItem {
  const block = { id: "b1", blockType: "focus", startTimeIso: t(start), endTimeIso: t(end) } as unknown as ScheduleBlock;
  return { id: "i1", block, kind: "focus-session", laneIndex: 0, laneCount: 1 };
}

describe("movedStartIso", () => {
  it("keeps 5-minute positions", () => {
    expect(movedStartIso(t("10:00"), 25, 25)).toBe(t("10:25"));
  });
  it("puts an odd start on the 5-minute grid", () => {
    expect(movedStartIso(t("10:03"), 5, 25)).toBe(t("10:10"));
  });
});

describe("movedStartIso day bounds", () => {
  it("does not move before the start of the day", () => {
    expect(movedStartIso(t("00:30"), -600, 25)).toBe(t("00:00"));
  });
  it("keeps the whole span (with break) inside the day", () => {
    expect(movedStartIso(t("23:00"), 600, 30)).toBe(t("23:30"));
  });
});

describe("clampResizeEndIso", () => {
  it("rounds to 5 minutes", () => {
    expect(clampResizeEndIso(t("09:00"), t("10:07"))).toBe(t("10:05"));
  });
  it("keeps 30 minutes minimum", () => {
    expect(clampResizeEndIso(t("09:00"), t("09:10"))).toBe(t("09:30"));
  });
});

describe("previewTimeRange", () => {
  const focus = item("10:00", "10:25");
  it("shows saved times when not dragging", () => {
    expect(previewTimeRange(focus, null, null)).toEqual({ startIso: t("10:00"), endIso: t("10:25") });
  });
  it("shows the moved times while dragging", () => {
    const move = { pointerId: 1, itemId: "i1", startClientY: 0, previewDeltaMinutes: 15 };
    expect(previewTimeRange(focus, move, null)).toEqual({ startIso: t("10:15"), endIso: t("10:40") });
  });
  it("shows the preview end while resizing", () => {
    const resize = { pointerId: 1, blockId: "b1", startClientY: 0, previewEndIso: t("10:50") };
    expect(previewTimeRange(focus, null, resize)).toEqual({ startIso: t("10:00"), endIso: t("10:50") });
  });
  it("drags the break start along with a focus block", () => {
    const withBreak = item("10:00", "10:25");
    withBreak.breakBlock = { id: "k1", blockType: "break", startTimeIso: t("10:25"), endTimeIso: t("10:30") } as unknown as ScheduleBlock;
    expect(itemSpanMinutes(withBreak)).toBe(30);
    const move = { pointerId: 1, itemId: "i1", startClientY: 0, previewDeltaMinutes: 15 };
    expect(previewTimeRange(withBreak, move, null).endIso).toBe(t("10:40"));
  });
});
