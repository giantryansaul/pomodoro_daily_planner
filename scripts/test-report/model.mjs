/**
 * Turns the JSON that Vitest and Playwright write into one plain shape the report page is drawn from.
 * Pure functions: no file or network access, and never a throw on missing or damaged input, because
 * the report matters most on the runs where something upstream went wrong.
 *
 * @typedef {"passed" | "failed" | "skipped" | "flaky"} Status
 * @typedef {{ name: string, status: Status, durationMs: number, error?: string, note?: string }} TestEntry
 * @typedef {{ title: string, tests: TestEntry[] }} Group  title "" means the top level of the file
 * @typedef {{ file: string, groups: Group[], error?: string }} FileEntry  error: the file failed outside any one test
 * @typedef {{ passed: number, failed: number, skipped: number, flaky: number, durationMs: number }} Totals
 * @typedef {{ kind: "unit" | "browser" | "screenshot", title: string, ran: boolean, files: FileEntry[], totals: Totals }} Section
 */

const GROUP_SEPARATOR = " › ";

/** Playwright project name → the section it becomes. Unknown projects are shown as browser tests under their own name. */
const PLAYWRIGHT_PROJECTS = {
  app: { kind: "browser", title: "Browser tests" },
  screenshot: { kind: "screenshot", title: "README screenshot" },
};

/** @returns {Totals} */
function emptyTotals() {
  return { passed: 0, failed: 0, skipped: 0, flaky: 0, durationMs: 0 };
}

/** @returns {Section} */
function emptySection(kind, title) {
  return { kind, title, ran: false, files: [], totals: emptyTotals() };
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function stripAnsi(text) {
  return text.replace(/\u001b\[[0-9;]*m/g, "");
}

/** Adds a test to the group with this title, creating the group at the end of the file's list if it is new. */
function addToGroup(fileEntry, groupTitle, test) {
  let group = fileEntry.groups.find((candidate) => candidate.title === groupTitle);
  if (!group) {
    group = { title: groupTitle, tests: [] };
    fileEntry.groups.push(group);
  }
  group.tests.push(test);
}

/** @param {FileEntry[]} files @returns {Totals} */
function totalsOf(files) {
  const totals = emptyTotals();
  for (const file of files) {
    // A file that failed outside its tests (it would not load, or a setup hook threw) is one failure.
    if (file.error !== undefined) totals.failed += 1;
    for (const group of file.groups) {
      for (const test of group.tests) {
        totals[test.status] += 1;
        totals.durationMs += test.durationMs;
      }
    }
  }
  totals.durationMs = Math.round(totals.durationMs);
  return totals;
}

function relativeTo(rootDir, filePath) {
  const root = rootDir.endsWith("/") ? rootDir : `${rootDir}/`;
  return filePath.startsWith(root) ? filePath.slice(root.length) : filePath;
}

const VITEST_STATUS = { passed: "passed", failed: "failed" };

/** Where a failure is shown when it belongs to the run as a whole, not to one file. */
const WHOLE_RUN = "(test run)";

/**
 * @param {unknown} json Parsed output of `vitest run --reporter=json`, or null when there is none.
 * @param {{ rootDir?: string }} [options] Folder that file paths are shown relative to.
 * @returns {Section}
 */
export function fromVitestJson(json, options = {}) {
  const section = emptySection("unit", "Unit tests");
  if (!isRecord(json) || !Array.isArray(json.testResults)) return section;
  const rootDir = options.rootDir ?? "";

  for (const fileResult of json.testResults) {
    if (!isRecord(fileResult)) continue;
    const fileEntry = { file: relativeTo(rootDir, String(fileResult.name ?? "unknown file")), groups: [] };
    for (const assertion of asArray(fileResult.assertionResults)) {
      if (!isRecord(assertion)) continue;
      // Anything that is neither passed nor failed (skipped, pending, todo) did not run.
      const status = VITEST_STATUS[assertion.status] ?? "skipped";
      const test = { name: String(assertion.title ?? "unnamed test"), status, durationMs: asNumber(assertion.duration) };
      const firstFailure = asArray(assertion.failureMessages)[0];
      if (status === "failed" && typeof firstFailure === "string") test.error = stripAnsi(firstFailure);
      addToGroup(fileEntry, asArray(assertion.ancestorTitles).map(String).join(GROUP_SEPARATOR), test);
    }
    // Vitest marks the file failed when it could not be loaded or a hook threw. No test is "failed" then
    // (there are none, or they show as skipped), so without this the report would call a red run passed.
    const hasFailedTest = fileEntry.groups.some((group) => group.tests.some((test) => test.status === "failed"));
    if (fileResult.status === "failed" && !hasFailedTest) {
      const message = typeof fileResult.message === "string" ? stripAnsi(fileResult.message).trim() : "";
      fileEntry.error = message || "This file failed outside its tests (for example in a setup hook). See the workflow log.";
    }
    if (fileEntry.groups.length > 0 || fileEntry.error !== undefined) section.files.push(fileEntry);
  }

  section.totals = totalsOf(section.files);
  if (json.success === false && section.totals.failed === 0) {
    section.files.push({
      file: WHOLE_RUN,
      groups: [],
      error: "Vitest reported this run as failed, but recorded no failing test or file. See the workflow log.",
    });
    section.totals = totalsOf(section.files);
  }
  section.ran = section.files.length > 0;
  return section;
}

const PLAYWRIGHT_STATUS = { expected: "passed", unexpected: "failed", flaky: "flaky", skipped: "skipped" };

/** Playwright file paths are relative to its test folder; show them from the repo root. */
const PLAYWRIGHT_TEST_DIR = "e2e";

/**
 * @param {unknown} json Parsed output of Playwright's `json` reporter, or null when there is none.
 * @returns {Section[]} One section per Playwright project, browser tests first. Always at least the browser section.
 */
export function fromPlaywrightJson(json) {
  /** @type {Map<string, Section>} */
  const byProject = new Map();
  /** @type {Map<string, Map<string, FileEntry>>} */
  const filesByProject = new Map();

  function sectionFor(projectName) {
    if (!byProject.has(projectName)) {
      const known = PLAYWRIGHT_PROJECTS[projectName] ?? { kind: "browser", title: `Browser tests (${projectName})` };
      byProject.set(projectName, emptySection(known.kind, known.title));
      filesByProject.set(projectName, new Map());
    }
    return byProject.get(projectName);
  }

  function fileEntryFor(projectName, file) {
    const section = sectionFor(projectName);
    const files = filesByProject.get(projectName);
    if (!files.has(file)) {
      const entry = { file: `${PLAYWRIGHT_TEST_DIR}/${file}`, groups: [] };
      files.set(file, entry);
      section.files.push(entry);
    }
    return files.get(file);
  }

  function visit(suite, file, describes) {
    if (!isRecord(suite)) return;
    for (const spec of asArray(suite.specs)) {
      if (!isRecord(spec)) continue;
      for (const run of asArray(spec.tests)) {
        if (!isRecord(run)) continue;
        const results = asArray(run.results).filter(isRecord);
        const status = PLAYWRIGHT_STATUS[run.status] ?? "skipped";
        const test = {
          name: String(spec.title ?? "unnamed test"),
          status,
          durationMs: results.reduce((sum, result) => sum + asNumber(result.duration), 0),
        };
        if (status === "failed") {
          const lastErrors = asArray(results.at(-1)?.errors).filter(isRecord);
          const message = lastErrors[0]?.message;
          if (typeof message === "string") test.error = stripAnsi(message);
        }
        const annotation = asArray(run.annotations).filter(isRecord)[0];
        if (status === "skipped" && typeof annotation?.type === "string") test.note = annotation.type;
        addToGroup(fileEntryFor(String(run.projectName ?? "app"), file), describes.join(GROUP_SEPARATOR), test);
      }
    }
    for (const child of asArray(suite.suites)) {
      if (isRecord(child)) visit(child, file, [...describes, String(child.title ?? "")]);
    }
  }

  if (isRecord(json)) {
    for (const fileSuite of asArray(json.suites)) {
      if (isRecord(fileSuite)) visit(fileSuite, String(fileSuite.file ?? fileSuite.title ?? "unknown file"), []);
    }
    // Errors outside any test (a spec file that would not load, a failing global setup) fail the browser tests.
    const runErrors = asArray(json.errors)
      .filter(isRecord)
      .map((error) => (typeof error.message === "string" ? stripAnsi(error.message).trim() : ""))
      .filter(Boolean);
    if (runErrors.length > 0) {
      sectionFor("app").files.push({ file: WHOLE_RUN, groups: [], error: runErrors.join("\n\n") });
    }
  }

  const sections = [...byProject.values()];
  for (const section of sections) {
    section.ran = section.files.length > 0;
    section.totals = totalsOf(section.files);
  }
  if (!sections.some((section) => section.kind === "browser")) sections.unshift(emptySection("browser", "Browser tests"));
  const order = { browser: 0, screenshot: 1 };
  return sections.sort((a, b) => order[a.kind] - order[b.kind]);
}

/**
 * The run as a whole. It failed if any test failed, or if the unit or browser tests did not run at all.
 * Flaky and skipped tests do not fail it.
 *
 * @param {Section[]} sections
 * @returns {{ status: "passed" | "failed", totals: Totals }}
 */
export function overall(sections) {
  const totals = emptyTotals();
  let failed = false;
  for (const section of sections) {
    for (const key of Object.keys(totals)) totals[key] += section.totals[key];
    if (section.totals.failed > 0) failed = true;
    if (!section.ran && section.kind !== "screenshot") failed = true;
  }
  return { status: failed ? "failed" : "passed", totals };
}
