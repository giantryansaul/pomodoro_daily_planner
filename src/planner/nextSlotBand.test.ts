import { describe, expect, it } from "vitest";
import { nextOpenSlotBand } from "./nextSlotBand";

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
