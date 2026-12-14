import { describe, expect, it } from "vitest";
import { addDaysIso, localDateIso } from "./constants";

describe("localDateIso", () => {
  it("uses the local calendar day, not the UTC one", () => {
    // 23:30 local on Nov 28 is already Nov 29 in UTC for any zone west of Greenwich.
    expect(localDateIso(new Date(2026, 10, 28, 23, 30))).toBe("2026-11-28");
  });

  it("pads month and day", () => {
    expect(localDateIso(new Date(2026, 0, 5, 12, 0))).toBe("2026-01-05");
  });
});

describe("addDaysIso", () => {
  it("adds days across the DST change and year end", () => {
    expect(addDaysIso("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDaysIso("2026-10-31", 2)).toBe("2026-11-02");
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIso("2026-11-29", 0)).toBe("2026-11-29");
  });
});
