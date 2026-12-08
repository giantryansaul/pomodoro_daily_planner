process.env.TZ = "America/Los_Angeles";

import { describe, expect, it } from "vitest";
import { mapStoreEventsToClientRows } from "./bootstrapMappers";

describe("mapStoreEventsToClientRows", () => {
  it("maps stored UTC event times to local HH:MM", () => {
    const [row] = mapStoreEventsToClientRows([{ id: "e1", dayPlanId: "d", title: "Standup",
      startTimeIso: "2026-11-29T17:00:00.000Z", endTimeIso: "2026-11-29T17:30:00.000Z" }]);
    expect(row).toMatchObject({ startTime: "09:00", endTime: "09:30", imported: false });
  });

  it("flags imported events", () => {
    const [row] = mapStoreEventsToClientRows([{ id: "e2", dayPlanId: "d", title: "Sync",
      startTimeIso: "2026-11-29T18:00:00.000Z", endTimeIso: "2026-11-29T18:30:00.000Z",
      source: "import", calendarKey: "me@example.com", externalId: "u1|2026-11-29T18:00:00.000Z" }]);
    expect(row?.imported).toBe(true);
  });
});
