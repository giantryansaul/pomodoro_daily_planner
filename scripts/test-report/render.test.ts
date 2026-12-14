import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromPlaywrightJson, fromVitestJson } from "./model.mjs";
import { renderHtml, renderMarkdown } from "./render.mjs";

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
}

const sections = [fromVitestJson(fixture("vitest.json"), { rootDir: "/repo" }), ...fromPlaywrightJson(fixture("playwright.json"))];
const meta = {
  refLabel: "PR #12",
  sha: "0123456789abcdef0123456789abcdef01234567",
  commitUrl: "https://example.test/commit/0123456",
  runUrl: "https://example.test/runs/99",
  generatedAt: "2026-06-15T16:00:00Z",
};

describe("renderHtml", () => {
  const html = renderHtml({
    meta,
    sections,
    playwrightReportHref: "e2e/index.html",
    screenshots: { light: "screenshots/pomday-light.png", dark: "screenshots/pomday-dark.png" },
  });

  it("is a complete HTML document", () => {
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("</html>");
  });

  it("lists every test by name", () => {
    for (const name of [
      "schedules focus blocks in priority order",
      "inserts a 5 minute break",
      "handles an empty task list",
      "a saved theme wins",
      "start runs the first unfinished block",
      "the clock counts down",
      "moves on when time runs out",
      "README screenshot (light)",
    ]) {
      expect(html).toContain(name);
    }
  });

  it("shows file paths and describe titles", () => {
    expect(html).toContain("src/planner.test.ts");
    expect(html).toContain("e2e/timer.spec.ts");
    expect(html).toContain("planner › breaks");
  });

  it("shows test names containing HTML as text", () => {
    expect(html).toContain("never overlaps &lt;fixed&gt; events &amp; more");
    expect(html).toContain("labels it &quot;&lt;task&gt; 1 of N&quot;");
    expect(html).not.toContain("<fixed>");
    expect(html).not.toContain("<task>");
  });

  it("shows error messages as text", () => {
    expect(html).toContain("Error: expected &lt;b&gt;24:00&lt;/b&gt; again");
    expect(html).not.toContain("<b>24:00</b>");
    expect(html).toContain("AssertionError: expected 2 to be 3");
  });

  it("says what was tested and links to the commit and the run", () => {
    expect(html).toContain("PR #12");
    expect(html).toContain(">0123456<");
    expect(html).toContain('href="https://example.test/commit/0123456"');
    expect(html).toContain('href="https://example.test/runs/99"');
  });

  it("gives the overall result and totals", () => {
    expect(html).toContain("Failed");
    expect(html).toContain("5 passed");
    expect(html).toContain("2 failed");
    expect(html).toContain("1 flaky");
    expect(html).toContain("2 skipped");
  });

  it("labels each status in words, not only by colour", () => {
    for (const word of ["passed", "failed", "skipped", "flaky"]) {
      expect(html).toContain(`class="status status-${word}"`);
    }
    expect(html).toContain("known issue");
  });

  it("links to the full Playwright report and shows both screenshots", () => {
    expect(html).toContain('href="e2e/index.html"');
    expect(html).toContain('src="screenshots/pomday-light.png"');
    expect(html).toContain('src="screenshots/pomday-dark.png"');
  });

  it("shows a file that failed to load, with its reason as text", () => {
    const section = fromVitestJson(
      {
        success: false,
        testResults: [{ name: "/repo/src/broken.test.ts", status: "failed", message: "Cannot find module '<x>'", assertionResults: [] }],
      },
      { rootDir: "/repo" },
    );
    const page = renderHtml({ meta, sections: [section] });
    expect(page).toContain("src/broken.test.ts");
    expect(page).toContain("Cannot find module &#39;&lt;x&gt;&#39;");
    expect(page).toContain("Failed");
    expect(page).toContain("1 failed");
  });

  it("writes very short durations as valid HTML", () => {
    expect(html).toContain("&lt;1 ms");
    expect(html).not.toContain("<1 ms");
  });

  it("needs no JavaScript", () => {
    expect(html).not.toContain("<script");
  });

  it("leaves out the screenshots and the Playwright link when there are none", () => {
    const bare = renderHtml({ meta, sections });
    expect(bare).not.toContain("<img");
    expect(bare).not.toContain("e2e/index.html");
  });

  it("says so when a section did not run", () => {
    const missing = renderHtml({ meta, sections: [fromVitestJson(null), ...fromPlaywrightJson(null)] });
    expect(missing).toContain("Unit tests");
    expect(missing).toContain("Browser tests");
    expect(missing.match(/did not run/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("works without commit or run links", () => {
    const local = renderHtml({ meta: { refLabel: "local", sha: "abcdef1234", generatedAt: meta.generatedAt }, sections });
    expect(local).toContain("local");
    expect(local).toContain("abcdef1");
  });
});

describe("renderMarkdown", () => {
  const markdown = renderMarkdown({ meta, sections, reportUrl: "https://example.test/report/" });

  it("starts with the overall result and totals", () => {
    expect(markdown).toContain("Failed");
    expect(markdown).toContain("5 passed");
    expect(markdown).toContain("2 failed");
  });

  it("has one line per section", () => {
    expect(markdown).toContain("| Unit tests |");
    expect(markdown).toContain("| Browser tests |");
    expect(markdown).toContain("| README screenshot |");
  });

  it("lists each failed test once, with its name as literal text", () => {
    // In a code span GitHub shows <tags>, @mentions and #numbers as typed instead of acting on them.
    expect(markdown).toContain("- `src/planner.test.ts` › `never overlaps <fixed> events & more`");
    expect(markdown).toContain('- `e2e/timer.spec.ts` › `labels it "<task> 1 of N"`');
    expect(markdown.match(/^- `/gm)).toHaveLength(2);
  });

  it("keeps a backtick in a test name from ending the code span", () => {
    const section = fromVitestJson(
      {
        testResults: [
          {
            name: "/repo/src/a.test.ts",
            status: "failed",
            assertionResults: [{ ancestorTitles: [], title: "calls `run` <!-- then hides", status: "failed", failureMessages: ["x"] }],
          },
        ],
      },
      { rootDir: "/repo" },
    );
    expect(renderMarkdown({ meta, sections: [section] })).toContain("- `src/a.test.ts` › `calls 'run' <!-- then hides`");
  });

  it("lists a file that failed outside its tests", () => {
    const section = fromVitestJson(
      { success: false, testResults: [{ name: "/repo/src/broken.test.ts", status: "failed", message: "Cannot find module", assertionResults: [] }] },
      { rootDir: "/repo" },
    );
    const text = renderMarkdown({ meta, sections: [section] });
    expect(text).toContain("Failed");
    expect(text).toContain("- `src/broken.test.ts` did not run cleanly");
  });

  it("links to the full report when there is one", () => {
    expect(markdown).toContain("https://example.test/report/");
    expect(renderMarkdown({ meta, sections })).not.toContain("https://example.test/report/");
  });

  it("says when a section did not run", () => {
    expect(renderMarkdown({ meta, sections: [fromVitestJson(null)] })).toContain("did not run");
  });
});
