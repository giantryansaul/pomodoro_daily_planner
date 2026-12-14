process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import { placePomodoros } from "../placement";
import { listTaskDropPreview, listTaskDropStartIso } from "./listTaskDrop";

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
