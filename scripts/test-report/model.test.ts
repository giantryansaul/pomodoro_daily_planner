import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromPlaywrightJson, fromVitestJson, overall } from "./model.mjs";

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
}

describe("fromVitestJson", () => {
  const section = fromVitestJson(fixture("vitest.json"), { rootDir: "/repo" });

  it("is a unit section that ran", () => {
    expect(section).toMatchObject({ kind: "unit", title: "Unit tests", ran: true });
  });

  it("lists files by their path inside the repo", () => {
    expect(section.files.map((file: { file: string }) => file.file)).toEqual(["src/planner.test.ts", "src/theme.test.ts"]);
  });

  it("groups tests by their describe blocks, in order of first appearance", () => {
    const planner = section.files[0];
    expect(planner.groups.map((group: { title: string }) => group.title)).toEqual(["planner", "planner › breaks"]);
    expect(planner.groups[0].tests.map((test: { name: string }) => test.name)).toEqual([
      "schedules focus blocks in priority order",
      "handles an empty task list",
    ]);
  });

  it("puts tests outside any describe in a group with an empty title", () => {
    expect(section.files[1].groups).toEqual([
      { title: "", tests: [{ name: "a saved theme wins", status: "passed", durationMs: 0.5 }] },
    ]);
  });

  it("counts passed, failed and skipped and adds up the time", () => {
    expect(section.totals).toEqual({ passed: 3, failed: 1, skipped: 1, flaky: 0, durationMs: 16 });
  });

  it("keeps the first failure message of a failed test", () => {
    const failed = section.files[0].groups[1].tests[1];
    expect(failed.status).toBe("failed");
    expect(failed.error).toBe("AssertionError: expected 2 to be 3\n    at /repo/src/planner.test.ts:42:17");
  });
});

describe("fromPlaywrightJson", () => {
  const sections = fromPlaywrightJson(fixture("playwright.json"));

  it("makes one section per project: browser tests, then the README screenshot", () => {
    expect(sections.map((section: { kind: string; title: string }) => [section.kind, section.title])).toEqual([
      ["browser", "Browser tests"],
      ["screenshot", "README screenshot"],
    ]);
  });

  it("groups tests by spec file and describe", () => {
    const [browser] = sections;
    expect(browser.files).toHaveLength(1);
    expect(browser.files[0].file).toBe("e2e/timer.spec.ts");
    expect(browser.files[0].groups[0].title).toBe("timer");
    expect(browser.files[0].groups[0].tests).toHaveLength(4);
  });

  it("marks a test that failed and then passed on retry as flaky, with the time of every attempt", () => {
    const flaky = sections[0].files[0].groups[0].tests[1];
    expect(flaky).toMatchObject({ name: "the clock counts down", status: "flaky", durationMs: 5700 });
  });

  it("keeps the last attempt's error for a failed test, without terminal colour codes", () => {
    const failed = sections[0].files[0].groups[0].tests[2];
    expect(failed.status).toBe("failed");
    expect(failed.error).toBe("Error: expected <b>24:00</b> again");
  });

  it("notes when a skipped test is parked as a known issue", () => {
    const parked = sections[0].files[0].groups[0].tests[3];
    expect(parked).toMatchObject({ status: "skipped", note: "fixme" });
  });

  it("counts each status", () => {
    expect(sections[0].totals).toEqual({ passed: 1, failed: 1, skipped: 1, flaky: 1, durationMs: 9400 });
    expect(sections[1].totals).toEqual({ passed: 1, failed: 0, skipped: 0, flaky: 0, durationMs: 6000 });
  });
});

describe("results that are missing or damaged", () => {
  it("a missing vitest result is a unit section that did not run", () => {
    expect(fromVitestJson(null)).toEqual({
      kind: "unit",
      title: "Unit tests",
      ran: false,
      files: [],
      totals: { passed: 0, failed: 0, skipped: 0, flaky: 0, durationMs: 0 },
    });
  });

  it("a missing playwright result is a browser section that did not run", () => {
    expect(fromPlaywrightJson(null)).toEqual([
      {
        kind: "browser",
        title: "Browser tests",
        ran: false,
        files: [],
        totals: { passed: 0, failed: 0, skipped: 0, flaky: 0, durationMs: 0 },
      },
    ]);
  });

  it.each([{}, { testResults: "nope" }, [], "text", 42])("vitest output shaped like %j does not throw", (value) => {
    expect(fromVitestJson(value).ran).toBe(false);
  });

  it.each([{}, { suites: "nope" }, [], "text", 42])("playwright output shaped like %j does not throw", (value) => {
    expect(fromPlaywrightJson(value)[0].ran).toBe(false);
  });

  it("a playwright run that listed no tests did not run", () => {
    expect(fromPlaywrightJson({ suites: [] })[0].ran).toBe(false);
  });
});

describe("overall", () => {
  const vitest = fixture("vitest.json") as { testResults: unknown[] };
  const passingUnit = fromVitestJson({ testResults: [vitest.testResults[1]] }, { rootDir: "/repo" });

  it("adds the sections together", () => {
    const result = overall([fromVitestJson(vitest, { rootDir: "/repo" }), ...fromPlaywrightJson(fixture("playwright.json"))]);
    expect(result.totals).toEqual({ passed: 5, failed: 2, skipped: 2, flaky: 1, durationMs: 15416 });
    expect(result.status).toBe("failed");
  });

  it("is failed when a unit or browser section did not run, even with no failures", () => {
    expect(overall([passingUnit, ...fromPlaywrightJson(null)]).status).toBe("failed");
    expect(overall([fromVitestJson(null)]).status).toBe("failed");
  });

  it("is passed when everything ran and nothing failed; flaky and skipped tests do not fail it", () => {
    const screenshotOnly = fromPlaywrightJson(fixture("playwright.json"))[1];
    expect(overall([passingUnit, screenshotOnly]).status).toBe("passed");
  });
});
