process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import { placePomodoros } from "../placement";
import { listTaskDropPreview, listTaskDropStartIso, listTaskPreviewAtPointer } from "./listTaskDrop";

const at = (hhmm: string) => new Date(`2026-12-13T${hhmm}:00`).getTime();
const busy = [{ startMs: at("09:40"), endMs: at("10:08") }];

describe("listTaskDropStartIso", () => {
  it("sends the pointer's start, so the store repeats the preview's computation", () => {
    const preview = listTaskDropPreview({ startMs: at("09:30"), remaining: 2, busy, dayEndMs: at("22:00") });
    const startIso = listTaskDropStartIso(preview);
    expect(startIso).toBe(new Date(at("09:30")).toISOString());
    const replayed = placePomodoros({ startMs: new Date(startIso as string).getTime(), count: 2, busy, dayEndMs: at("22:00") });
    expect(replayed.placed).toEqual(preview?.placed);
  });

  it("returns null off the grid or when nothing fits before the day end", () => {
    expect(listTaskDropStartIso(null)).toBeNull();
    const late = listTaskDropPreview({ startMs: at("21:45"), remaining: 1, busy: [], dayEndMs: at("22:00") });
    expect(late?.unplacedCount).toBe(1);
    expect(listTaskDropStartIso(late)).toBeNull();
  });

  it("listTaskDropPreview is null when the pointer is off the grid", () => {
    expect(listTaskDropPreview({ startMs: null, remaining: 2, busy, dayEndMs: at("22:00") })).toBeNull();
  });
});

describe("listTaskPreviewAtPointer", () => {
  // 08:00-22:00 grid, 14 hours tall at 60px an hour.
  const bounds = { startHour: 8, endHour: 22, totalMinutes: 14 * 60 };
  const gridAt = (top: number) => ({ left: 100, right: 500, top, height: 14 * 60 });
  const base = { remaining: 1, busy: [], dayEndMs: at("22:00"), bounds, dateIso: "2026-12-13" };

  it("recomputes from the last pointer position when the grid scrolls under a still pointer", () => {
    const pointer = { clientX: 200, clientY: 300 };
    const before = listTaskPreviewAtPointer({ ...base, pointer, gridRect: gridAt(0) });
    expect(before?.startMs).toBe(at("13:00"));
    // The wheel scrolls the grid up 60px (one hour); the pointer has not moved.
    const after = listTaskPreviewAtPointer({ ...base, pointer, gridRect: gridAt(-60) });
    expect(after?.startMs).toBe(at("14:00"));
    // A release without moving drops where the ghosts now show.
    expect(listTaskDropStartIso(after)).toBe(new Date(at("14:00")).toISOString());
  });

  it("is null when the pointer is beside the grid or there is no grid", () => {
    expect(listTaskPreviewAtPointer({ ...base, pointer: { clientX: 50, clientY: 300 }, gridRect: gridAt(0) })).toBeNull();
    expect(listTaskPreviewAtPointer({ ...base, pointer: { clientX: 200, clientY: 300 }, gridRect: null })).toBeNull();
  });
});
