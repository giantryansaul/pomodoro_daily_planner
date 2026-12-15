import { describe, expect, it } from "vitest";
import { keyboardPlacementStartIso, nextOpenSlotBand } from "./nextSlotBand";

const MIN = 60_000;
const start = Date.UTC(2026, 11, 13, 10, 0);

describe("nextOpenSlotBand", () => {
  it("is null without a slot or a task", () => {
    expect(nextOpenSlotBand(null, { serverId: "t", title: "A" })).toBeNull();
    expect(nextOpenSlotBand({ startMs: start, endMs: start + 60 * MIN }, null)).toBeNull();
    expect(nextOpenSlotBand({ startMs: start, endMs: start + 60 * MIN }, { title: "A" })).toBeNull();
  });

  it("covers one pomodoro of a long gap", () => {
    const band = nextOpenSlotBand({ startMs: start, endMs: start + 240 * MIN }, { serverId: "t", title: "Write" });
    expect(band).toEqual({
      startIso: new Date(start).toISOString(),
      endIso: new Date(start + 30 * MIN).toISOString(),
      taskId: "t",
      taskTitle: "Write",
    });
  });

  it("is cut short by a gap under 30 minutes", () => {
    const band = nextOpenSlotBand({ startMs: start, endMs: start + 20 * MIN }, { serverId: "t", title: "A" });
    expect(band?.endIso).toBe(new Date(start + 20 * MIN).toISOString());
  });
});

describe("keyboardPlacementStartIso", () => {
  const slot = { startMs: start, endMs: start + 60 * MIN };

  it("places at the next open slot when the handle is activated from the keyboard", () => {
    // Enter or Space on a button fires a click with detail 0.
    expect(keyboardPlacementStartIso(0, slot)).toBe(new Date(start).toISOString());
  });

  it("does nothing for a mouse click, which ends a pointer drag that did not move", () => {
    expect(keyboardPlacementStartIso(1, slot)).toBeNull();
  });

  it("does nothing when there is no open slot", () => {
    expect(keyboardPlacementStartIso(0, null)).toBeNull();
  });
});
