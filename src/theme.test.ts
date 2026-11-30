import { describe, expect, it } from "vitest";
import { resolveInitialTheme } from "./theme";

describe("resolveInitialTheme", () => {
  it("uses a saved theme over the system setting", () => {
    expect(resolveInitialTheme("paper", true)).toBe("paper");
    expect(resolveInitialTheme("light", true)).toBe("light");
  });

  it("follows the system setting when nothing is saved", () => {
    expect(resolveInitialTheme(null, true)).toBe("dark");
    expect(resolveInitialTheme(null, false)).toBe("light");
  });

  it("ignores a saved value that is not a known theme", () => {
    expect(resolveInitialTheme("neon", false)).toBe("light");
    expect(resolveInitialTheme(42, true)).toBe("dark");
  });
});
