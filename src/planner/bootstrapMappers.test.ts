import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mapStoreEventsToClientRows } from "./bootstrapMappers";
import type { FixedEvent } from "../types";

function makeEvent(id: string, startTimeIso: string, endTimeIso: string): FixedEvent {
  return { id, dayPlanId: "day-1", title: `Event ${id}`, startTimeIso, endTimeIso };
}

describe("mapStoreEventsToClientRows", () => {
  // Pin a non-UTC zone so UTC ISO strings (from `toISOString()`) differ from local wall-clock time.
  const originalTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/New_York";
  });
  afterAll(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it("runs in a non-UTC zone", () => {
    expect(new Date(2026, 10, 28, 10, 0).getTimezoneOffset()).not.toBe(0);
  });

  it("shows local times for UTC ISO strings written by timeline edits", () => {
    const start = new Date(2026, 10, 28, 10, 15).toISOString();
    const end = new Date(2026, 10, 28, 11, 45).toISOString();
    const [row] = mapStoreEventsToClientRows([makeEvent("e1", start, end)]);
    expect(row).toMatchObject({ serverId: "e1", startTime: "10:15", endTime: "11:45" });
  });

  it("shows local times for local ISO strings created from calendar slots", () => {
    const [row] = mapStoreEventsToClientRows([makeEvent("e1", "2026-11-28T10:00:00", "2026-11-28T10:30:00")]);
    expect(row).toMatchObject({ startTime: "10:00", endTime: "10:30" });
  });

  it("reuses client ids from previous rows by server id", () => {
    const events = [
      makeEvent("e1", "2026-11-28T10:00:00", "2026-11-28T10:30:00"),
      makeEvent("e2", "2026-11-28T11:00:00", "2026-11-28T11:30:00"),
    ];
    const previous = [{ clientId: "c-1", serverId: "e1", title: "Old", startTime: "09:00", endTime: "09:30" }];
    const rows = mapStoreEventsToClientRows(events, previous);
    expect(rows[0]?.clientId).toBe("c-1");
    expect(rows[1]?.clientId).toBeTruthy();
    expect(rows[1]?.clientId).not.toBe("c-1");
  });
});
