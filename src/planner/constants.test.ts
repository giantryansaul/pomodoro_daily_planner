import { describe, expect, it } from "vitest";
import { localDateIso } from "./constants";

describe("localDateIso", () => {
  it("uses the local calendar day, not the UTC one", () => {
    // 23:30 local on Nov 28 is already Nov 29 in UTC for any zone west of Greenwich.
    expect(localDateIso(new Date(2026, 10, 28, 23, 30))).toBe("2026-11-28");
  });

  it("pads month and day", () => {
    expect(localDateIso(new Date(2026, 0, 5, 12, 0))).toBe("2026-01-05");
  });
});
