#!/usr/bin/env node
/**
 * Builds the static test report folder from the JSON that Vitest and Playwright wrote.
 *
 *   node scripts/build-test-report.mjs --out <dir>
 *     [--vitest <file>] [--playwright <file>] [--playwright-report <dir>] [--screenshots <dir>]
 *
 * Writes <dir>/index.html and <dir>/summary.md, and copies the Playwright HTML report to <dir>/e2e/
 * and the README screenshots to <dir>/screenshots/. Any input may be missing: the page then says that
 * part did not run. Exits 0 whether or not the tests passed (the test commands report that); it only
 * fails on its own errors.
 *
 * What was tested comes from the environment: REPORT_REF_LABEL ("main", "PR #12"; default "local"),
 * REPORT_SHA (default: the current commit), REPORT_COMMIT_URL, REPORT_RUN_URL, and REPORT_URL
 * (where this report will be published; linked from summary.md).
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fromPlaywrightJson, fromVitestJson, overall } from "./test-report/model.mjs";
import { renderHtml, renderMarkdown } from "./test-report/render.mjs";

const { values: args } = parseArgs({
  options: {
    out: { type: "string" },
    vitest: { type: "string" },
    playwright: { type: "string" },
    "playwright-report": { type: "string" },
    screenshots: { type: "string" },
  },
});

if (!args.out) {
  console.error("Usage: build-test-report.mjs --out <dir> [--vitest <file>] [--playwright <file>] [--playwright-report <dir>] [--screenshots <dir>]");
  process.exit(2);
}

/** The parsed file, or null if it is absent or not JSON. */
function readJsonOrNull(path) {
  if (!path || !existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    console.warn(`Ignoring ${path}: it is not valid JSON.`);
    return null;
  }
}

function currentCommit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

const outDir = resolve(args.out);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const sections = [
  fromVitestJson(readJsonOrNull(args.vitest), { rootDir: process.cwd() }),
  ...fromPlaywrightJson(readJsonOrNull(args.playwright)),
];

let playwrightReportHref;
if (args["playwright-report"] && existsSync(join(args["playwright-report"], "index.html"))) {
  cpSync(args["playwright-report"], join(outDir, "e2e"), { recursive: true });
  playwrightReportHref = "e2e/index.html";
}

const screenshots = {};
for (const theme of ["light", "dark"]) {
  const file = `pomday-${theme}.png`;
  if (args.screenshots && existsSync(join(args.screenshots, file))) {
    mkdirSync(join(outDir, "screenshots"), { recursive: true });
    cpSync(join(args.screenshots, file), join(outDir, "screenshots", file));
    screenshots[theme] = `screenshots/${file}`;
  }
}

const meta = {
  refLabel: process.env.REPORT_REF_LABEL || "local",
  sha: process.env.REPORT_SHA || currentCommit(),
  commitUrl: process.env.REPORT_COMMIT_URL || undefined,
  runUrl: process.env.REPORT_RUN_URL || undefined,
  generatedAt: new Date().toISOString(),
};

writeFileSync(join(outDir, "index.html"), renderHtml({ meta, sections, playwrightReportHref, screenshots }));
writeFileSync(join(outDir, "summary.md"), renderMarkdown({ meta, sections, reportUrl: process.env.REPORT_URL || undefined }));

const result = overall(sections);
console.log(`Test report written to ${join(args.out, "index.html")}: ${result.status}, ${result.totals.passed} passed, ${result.totals.failed} failed.`);
