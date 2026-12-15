# PR Checks, Browser Tests, Test Report and README Screenshot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Pom Day required PR checks (lint, build, unit, Playwright), a static page listing every test that ran, and a README that leads with pomday.com and a screenshot CI keeps current.

**Architecture:** One GitHub Actions workflow runs four check jobs plus a `report` job. A dependency-free Node script turns Vitest and Playwright JSON into one static `index.html`; a shell script publishes it, Playwright's own HTML report and two README screenshots to a history-free `gh-pages` branch served by GitHub Pages. Playwright runs against the production build on a paused fake clock in a fixed timezone.

**Tech Stack:** GitHub Actions, GitHub Pages, `@playwright/test` (Chromium), Vitest 3, Node 22, bash, `gh` CLI.

**Spec:** [docs/superpowers/specs/2026-12-13-pr-checks-test-report-and-readme-screenshot-design.md](../specs/2026-12-13-pr-checks-test-report-and-readme-screenshot-design.md)

## Global Constraints

- Work on branch `ops/pr-checks-and-readme-screenshot`, cut from `origin/main`. The working tree has unrelated uncommitted files (`.cursor/`, `.claude/`, `GLOSSARY.md`, `docs/research/`, `scripts/remove_lines_app.py`); never `git add -A` or `git add .`, add paths by name.
- Node from nvm: `. ~/.nvm/nvm.sh && nvm use` before any `npm`/`npx` command.
- Commits: Conventional Commits with mandatory scope (`ops`, `test`, `docs`, `ui`). No attribution or agent footers. **No push and no GitHub setting change without the user's go-ahead in the session.**
- Chromium only. `locale: "en-US"`, `timezoneId: "America/Los_Angeles"`.
- No app behaviour, layout or styling changes. App edits are limited to accessible names a test needs; `data-testid` only as a last resort.
- A test that exposes behaviour that looks wrong is reported to the user. It is not asserted as correct and not fixed here.
- First-party GitHub actions only (`actions/checkout`, `actions/setup-node`, `actions/cache`, `actions/upload-artifact`, `actions/download-artifact`), pinned to major versions. No `pull_request_target`.
- Check names are exactly `lint`, `build`, `unit`, `e2e`, `report`.
- Pages site: `https://giantryansaul.github.io/pomodoro_daily_planner/`. Screenshot files: `screenshots/pomday-light.png`, `screenshots/pomday-dark.png`.
- Nothing generated is committed to `main`.

## Review Focus

1. **A check job dies before writing its JSON** (or writes an empty/truncated file): the report page still builds and says that section did not run. Pinned in Task 7.
2. **Test names containing HTML** (the timer label test is literally "`<task> 1 of N`"): shown as text, never interpreted. Pinned in Task 7.
3. **Two publishes finish at once** (two PRs, or a PR and `main`): both folders survive and the branch is still one commit. Pinned in Task 8.
4. **Tests fail**: the report is still built, published and linked from the PR, and says "failed". Pinned in Task 8.
5. **PR from a fork** (read-only token), and **closing a PR that never published**: the run does not go red because of publishing; cleanup is a no-op. Pinned in Task 8.

## File Structure

| Path | Responsibility |
| --- | --- |
| `playwright.config.ts` | Projects `app` and `screenshot`, web server, reporters, locale/timezone |
| `tsconfig.e2e.json` | Type-checks `e2e/` and `playwright.config.ts` as part of `npm run build` |
| `e2e/support/app.ts` | Shared helpers: open on frozen clock, add task/event, locate rows and blocks |
| `e2e/*.spec.ts` | One spec per scenario group |
| `e2e/readme-screenshot.spec.ts` | Builds the demo day and writes the two PNGs |
| `scripts/test-report/model.mjs` | Pure: Vitest/Playwright JSON → sections |
| `scripts/test-report/render.mjs` | Pure: sections → HTML string, Markdown string |
| `scripts/test-report/model.test.ts`, `render.test.ts`, `fixtures/` | Vitest tests for the two modules |
| `scripts/build-test-report.mjs` | CLI: reads files and env, writes the output folder |
| `scripts/publish-pages.sh` | Put or remove a folder on `gh-pages`, single commit, race-safe |
| `scripts/publish-pages.test.sh` | Exercises the script against a local bare repo |
| `.github/workflows/ci.yml` | The five jobs |
| `.github/workflows/pr-report-cleanup.yml` | Removes `/pr/<n>/` when a PR closes |

---

### Task 1: Playwright scaffold, shared helpers, first-run spec

**Files:**
- Create: `playwright.config.ts`, `tsconfig.e2e.json`, `e2e/support/app.ts`, `e2e/first-run.spec.ts`
- Modify: `package.json`, `tsconfig.json` (add the reference), `.gitignore`, `eslint.config.js` only if lint complains about Node globals in `e2e/`

**Interfaces — Produces (`e2e/support/app.ts`):**

```ts
/** Monday 15 June 2026, 9:00 AM Pacific. Explicit offset: the runner's own timezone must not matter. */
export const FROZEN_NOW = new Date("2026-06-15T09:00:00-07:00");

/** Installs the fake clock at `at`, loads "/", waits for the app header, then pauses the clock. */
export function openApp(page: Page, opts?: { at?: Date; colorScheme?: "light" | "dark" }): Promise<void>;
/** Moves the paused clock forward, firing every timer tick (clock.runFor, not fastForward). */
export function advance(page: Page, seconds: number): Promise<void>;
/** Reloads on the same clock instant the page has reached, paused again. */
export function reloadApp(page: Page): Promise<void>;

/** Hovers the calendar grid at `hhmm` (24h, on a half hour) and advances 100 ms so the 70 ms hover popover opens. */
export function hoverEmptySlot(page: Page, hhmm: string): Promise<void>;
export function addTask(page: Page, task: { title: string; at: string; pomodoros?: 1 | 2 | 3 | 4 | 5 }): Promise<void>;
export function addEvent(page: Page, event: { title: string; start: string; end: string }): Promise<void>;

/** Row in "Today's Tasks" (one-off or recurring) whose title is exactly `title`. */
export function taskRow(page: Page, title: string): Locator;
/** Row under "Calendar events" whose title is exactly `title`. */
export function eventRow(page: Page, title: string): Locator;
/** Calendar blocks whose label is exactly `label` (a task with N pomodoros yields N). */
export function calendarBlocks(page: Page, label: string): Locator;
export function timerCard(page: Page): Locator;
/** Opens the Options panel if closed and returns it. */
export function openOptions(page: Page): Promise<Locator>;
```

npm scripts produced: `test:e2e` (`playwright test --project=app`), `test:e2e:ui` (`playwright test --project=app --ui`).

- [ ] **Step 1:** `git switch -c ops/pr-checks-and-readme-screenshot origin/main`. Install `@playwright/test` as a dev dependency and `npx playwright install chromium` (if system libraries are missing, report the exact `npx playwright install-deps chromium` line to the user rather than using sudo).
- [ ] **Step 2: Config.** `playwright.config.ts`: `testDir: "e2e"`; `fullyParallel: true`; `forbidOnly: !!process.env.CI`; `retries: process.env.CI ? 1 : 0`; `use: { baseURL: "http://localhost:4173", locale: "en-US", timezoneId: "America/Los_Angeles", trace: "on-first-retry", screenshot: "only-on-failure" }`; projects `app` (Desktop Chrome, `testIgnore: /readme-screenshot/`) and `screenshot` (`testMatch: /readme-screenshot/`, viewport 1440×900, `deviceScaleFactor: 2`); `webServer: { command: "npm run build && npx vite preview --port 4173 --strictPort", url: "http://localhost:4173", reuseExistingServer: !process.env.CI }`; reporters `list`, `["html", { open: "never", outputFolder: "playwright-report" }]`, `["json", { outputFile: "test-results/playwright.json" }]`, plus `github` when `CI`.
- [ ] **Step 3:** `tsconfig.e2e.json` modelled on `tsconfig.node.json` (`types: ["node"]`, `lib` adds `"DOM"`, include `e2e` and `playwright.config.ts`), referenced from `tsconfig.json`. `.gitignore`: `playwright-report/`, `test-results/`, `test-report/`, `blob-report/`.
- [ ] **Step 4: Write `e2e/first-run.spec.ts`** (fails: helpers do not exist):
  - `shows the frozen date and weekday`: header contains `June 15` and `Monday` (confirm exact format against `usePlannerDayState` `dateParts`).
  - `lists the four default recurring items`: `Inbox zero`, `Read technical post`, `Exercise`, `Lunch` are each visible in the timer column.
  - `generates a timeline on first load`: at least one focus block is on the calendar.
  - `timer starts idle`: timer card contains `State: idle`; "Start timer" enabled, "Pause timer" disabled.
- [ ] **Step 5:** Run `npm run test:e2e`. Expected: FAIL (helpers missing).
- [ ] **Step 6: Implement the helpers.** Locate by role and accessible name scoped to the row (`getByRole("listitem").filter({ has: exact-title locator })`). `hoverEmptySlot` computes y from the grid's bounding box and the visible hour range read from the axis labels. If a control cannot be found by role/name, add the smallest accessible name to the app (expected candidates: a labelled region for the calendar grid, for "Today's Tasks" and "Calendar events" lists, and the timer card).
- [ ] **Step 7:** Run `npm run test:e2e`, `npm run lint`, `npm run build`, `npm run test`. Expected: all pass; unit count still 52.
- [ ] **Step 8:** Commit `test(all): add Playwright scaffold and first-run browser tests`.

### Task 2: Day times, options and persistence specs

**Files:** Create `e2e/day-times.spec.ts`, `e2e/options.spec.ts`, `e2e/persistence.spec.ts`.
**Interfaces — Consumes:** Task 1 helpers.

- [ ] **Step 1: Write the tests.**
  - `day-times`: `changing day start moves the first hour on the calendar axis` (set start `09:00` → axis no longer shows `7 AM`, shows `9 AM`); `changing day end moves the last hour` (set end `17:00` → `7 PM` gone); `day end only offers times after day start` (start `12:00` → end select has no option at or before 12:00 PM); `day times survive a reload`.
  - `options`: `theme choice sets data-theme and survives reload` (each of `light`, `dark`, `paper`: `document.documentElement.dataset.theme`); `options panel closes on Escape`; `reset day clears completions and timer progress` (complete "Inbox zero", start timer, advance 60 s, Reset day → Complete button back, `State: idle`, full time); `clear day removes one-off tasks and events and keeps recurring items`.
  - `persistence`: `tasks, events and day bounds survive a reload` (add one of each, change start, `reloadApp`, all still present).
- [ ] **Step 2:** Run; fix helper gaps; all pass. Each test must pass 3× in a row: `npx playwright test --project=app --repeat-each=3 e2e/day-times.spec.ts e2e/options.spec.ts e2e/persistence.spec.ts`.
- [ ] **Step 3:** Commit `test(ui): cover day times, options and persistence in the browser`.

### Task 3: Tasks, events and pomodoro-count specs

**Files:** Create `e2e/tasks.spec.ts`, `e2e/events.spec.ts`, `e2e/pomodoro-count.spec.ts`.
**Interfaces — Consumes:** Task 1 helpers.

- [ ] **Step 1: Write the tests.**
  - `tasks`: `adding a task from an empty slot lists it and schedules its sessions` (title "Write report", 3 pomodoros → row visible, `calendarBlocks` count 3); `cancelling the task dialog adds nothing`; `removing a task removes its row and its sessions`; `renaming a task from the calendar updates the row` (Edit → "Timeline label" → Save); `make recurring moves the task to the recurring rows and stop repeating moves it back` (row gains/loses "Stop repeating…" pressed button).
  - `events`: `adding an event lists it with its time range and shows it on the calendar` (start `13:00`, end `14:00` → row shows `1:00 PM–2:00 PM`); `focus sessions never overlap an event` (parse every block's time range from the calendar; none intersects 1:00–2:00 PM); `editing an event's start and end updates both views`; `removing an event removes both`; `make recurring / stop repeating`.
  - `pomodoro-count`: `add pomodoro adds one session`; `remove pomodoro removes one`; `add is disabled at 5 and remove at 1`; `works on a recurring task row`.
- [ ] **Step 2:** Run with `--repeat-each=3`; all pass.
- [ ] **Step 3:** Commit `test(ui): cover tasks, events and pomodoro counts in the browser`.

### Task 4: Timer and completion specs

**Files:** Create `e2e/timer.spec.ts`, `e2e/completion.spec.ts`.
**Interfaces — Consumes:** Task 1 helpers. Each test adds its own task ("Deep work", 2 pomodoros) so labels are known.

- [ ] **Step 1: Read first.** `src/hooks/useTimerControls.ts`, `useTimerTick.ts`, `useTimelineActions.ts` (`completeBlock`), and find what happens when elapsed reaches the block length. Write the run-out test to match what the code does; if nothing advances the timer at zero, say so to the user.
- [ ] **Step 2: Write the tests.**
  - `timer`: `start runs the first block and labels it "<task> 1 of N"` (`State: running`); `the clock counts down while running` (advance 60 s → `24:00`); `pause freezes the time and start resumes it` (pause, advance 60 s → unchanged; start, advance 60 s → `23:00`); `reset returns the block to full length, paused` (`25:00`, `State: paused`); `go to next break switches to a break block` (`5:00` and a break label); `skip to next task moves to the next focus block`; `playing a block from the calendar makes it active` (that block has class `active`); `when a block's time runs out …` (per Step 1); `reloading mid-session keeps the active block`.
  - `completion`: `completing a task strikes it through and offers undo` (title has `is-completed`; button reads Undo; its calendar blocks offer "Undo complete …"); `undo restores the task`; `completing one session from the calendar marks only that session`; `completing the active session moves the timer to the next block`; `a completed recurring item is still completed after reload`.
- [ ] **Step 3:** Run with `--repeat-each=5` (timer tests are the likeliest to be flaky); all pass.
- [ ] **Step 4:** Commit `test(ui): cover the timer and completion in the browser`.

### Task 5: Conflicts, drag and resize specs

**Files:** Create `e2e/conflicts.spec.ts`, `e2e/drag-resize.spec.ts`.

- [ ] **Step 1: Write the tests.**
  - `conflicts`: `overlapping blocks raise a banner naming the clash` (create the overlap by editing an event's time onto a focus session; `role="alert"` contains "timeline conflict" and both labels); `regenerate timeline clears the banner`.
  - `drag-resize`: `dragging a block moves it to the dropped time` (pointer down on the block body, move in steps, up; time range changed by the dragged amount, snapped as the code snaps); `resizing an event by its handle changes its end time` (drag `Resize <label>` separator down one hour).
- [ ] **Step 2:** Run with `--repeat-each=5`. If a drag test cannot be made stable, mark it `test.fixme` with the reason and tell the user.
- [ ] **Step 3:** Commit `test(ui): cover conflicts, drag and resize in the browser`.

### Task 6: README screenshot generator

**Files:** Create `e2e/readme-screenshot.spec.ts`. Modify `package.json` (script `screenshot`: `playwright test --project=screenshot`).
**Interfaces — Consumes:** Task 1 helpers. **Produces:** `test-results/screenshots/pomday-light.png` and `pomday-dark.png`.

- [ ] **Step 1:** One test per theme (`light`, `dark`), each: `openApp` at 7:00 AM, add 4–5 realistically named one-off tasks with varied pomodoro counts and 2 events (a late-morning meeting, an afternoon one), complete the first couple of sessions, start the timer on a mid-morning session and `advance` about 9 minutes so the progress bar is part-filled, select the theme through Options, close Options, move the mouse off the calendar, then `page.screenshot({ path, animations: "disabled" })` (viewport only).
- [ ] **Step 2:** Run `npm run screenshot`; open both PNGs and check them by eye: 2880×1800, no open popover or dialog, no clipped text, timer mid-session, light and dark clearly different. Run twice and confirm the files are byte-identical between runs (`sha256sum`).
- [ ] **Step 3:** Show the user both images.
- [ ] **Step 4:** Commit `ops(all): generate the README screenshot with Playwright`.

### Task 7: Test report page

**Files:**
- Create: `scripts/test-report/model.mjs`, `render.mjs`, `model.test.ts`, `render.test.ts`, `fixtures/vitest.json`, `fixtures/playwright.json`, `scripts/build-test-report.mjs`
- Modify: `vitest.config.ts` (`include` adds `scripts/**/*.test.ts`), `package.json` (scripts)

**Interfaces — Produces:**

```js
/** @typedef {"passed"|"failed"|"skipped"|"flaky"} Status */
/** @typedef {{ name: string, status: Status, durationMs: number, error?: string }} TestEntry */
/** @typedef {{ title: string, tests: TestEntry[] }} Group            // title "" = top level of the file */
/** @typedef {{ file: string, groups: Group[] }} FileEntry */
/** @typedef {{ passed: number, failed: number, skipped: number, flaky: number, durationMs: number }} Totals */
/** @typedef {{ kind: "unit"|"browser"|"screenshot", title: string, ran: boolean, files: FileEntry[], totals: Totals }} Section */
/** @typedef {{ refLabel: string, sha: string, commitUrl?: string, runUrl?: string, generatedAt: string }} Meta */

// model.mjs
export function fromVitestJson(json /* parsed object | null */) /* : Section */;
export function fromPlaywrightJson(json /* parsed object | null */) /* : Section[]  — one per Playwright project: "app" → kind "browser", "screenshot" → kind "screenshot" */;
export function overall(sections) /* : { status: "passed"|"failed", totals: Totals } — failed if any section failed>0 or a unit/browser section did not run */;

// render.mjs
export function renderHtml({ meta, sections, playwrightReportHref, screenshots /* {light?: string, dark?: string} hrefs */ }) /* : string */;
export function renderMarkdown({ meta, sections, reportUrl }) /* : string */;
```

CLI: `node scripts/build-test-report.mjs --out <dir> [--vitest <file>] [--playwright <file>] [--playwright-report <dir>] [--screenshots <dir>]`. Meta from env `REPORT_REF_LABEL` (default `local`), `REPORT_SHA` (default `git rev-parse HEAD`), `REPORT_COMMIT_URL`, `REPORT_RUN_URL`. Writes `<out>/index.html` and `<out>/summary.md`, copies the Playwright report to `<out>/e2e/` and screenshots to `<out>/screenshots/`. Exits 0 whether or not tests passed (the check jobs carry pass/fail); exits non-zero only on its own errors.

npm scripts: `test:unit:json` (`vitest run --reporter=default --reporter=json --outputFile=test-results/vitest.json`), `test:report` (run unit JSON, then `playwright test` for both projects, then the CLI into `test-report/`, with the report still built when tests fail).

- [ ] **Step 1: Fixtures.** Capture real output once (`npm run test:unit:json`; `test-results/playwright.json` from Task 1–6) and trim each to a small file that still contains: a passing test, a failing test with an error message, a skipped test, nested `describe`s, and for Playwright a test that failed then passed on retry and a test in the `screenshot` project. Hand-edit to create the failing/flaky cases.
- [ ] **Step 2: Write failing tests.**
  - `model.test.ts`: `groups vitest tests by file then describe`; `counts passed, failed and skipped`; `keeps the failure message`; `marks a retried-then-passed playwright test flaky`; `splits playwright projects into browser and screenshot sections`; `a null input yields a section with ran: false and zero totals`; `an object missing its expected arrays yields ran: false, not a throw`; `overall is failed when a unit or browser section did not run`.
  - `render.test.ts`: `lists every test name`; `escapes HTML in test names` (a test named `<task> 1 of N & more` appears as `&lt;task&gt; 1 of N &amp; more` and the string `<task>` is absent); `escapes HTML in error messages`; `a section that did not run says "did not run"`; `shows the ref label, short sha and run link`; `omits the screenshots block when none are given`; `contains no <script>`; `markdown has the totals line and one bullet per failed test`.
- [ ] **Step 3:** Run `npm run test`. Expected: the new files fail (modules missing).
- [ ] **Step 4: Implement** `model.mjs`, `render.mjs`, the CLI. Page: inline CSS only, system font stack, `prefers-color-scheme` light/dark, status shown by both a text mark and colour, file paths as section sub-headings, failed tests expanded with the error in a `<pre>`.
- [ ] **Step 5:** `npm run test` passes. Run `npm run test:report` and open `test-report/index.html` in a browser by eye: every unit and browser test listed, link to `e2e/index.html` works, screenshots shown.
- [ ] **Step 6:** Show the user the page (screenshot of it, light and dark).
- [ ] **Step 7:** Commit `ops(all): build a static test report page from test results`.

### Task 8: CI workflow, Pages publishing, PR cleanup

**Files:** Create `.github/workflows/ci.yml`, `.github/workflows/pr-report-cleanup.yml`, `scripts/publish-pages.sh`, `scripts/publish-pages.test.sh`.

**Interfaces — Produces:**

```
scripts/publish-pages.sh put <source-dir> <dest-subdir>     # replace <dest-subdir> with <source-dir>'s contents
scripts/publish-pages.sh remove <dest-subdir>               # delete it; succeeds if absent or if the branch does not exist
  env PAGES_REMOTE   (default: origin)        git remote or URL to push to
  env PAGES_BRANCH   (default: gh-pages)
  env SEED_SCREENSHOTS_FROM (optional dir)    with put: copied to /screenshots/ only if /screenshots/ is absent
```

Behaviour: fetch the branch into a temp dir (or start empty); apply the change; ensure root files `index.html` (meta-refresh to `main/`), `.nojekyll`, `vercel.json` (`{"git":{"deploymentEnabled":false}}` — confirm the shape against Vercel's docs with a web lookup); commit the whole tree as **one parentless commit**; push with `--force-with-lease=<branch>:<sha fetched>` (plain push when the branch is new); on rejection re-fetch and redo, up to 5 attempts with a short random sleep. Commit author `github-actions[bot]`.

No Actions `concurrency` group is used for publishing: GitHub keeps only one pending job per group and cancels the rest, which would drop reports. The lease-and-retry loop is what makes concurrent publishes safe. (This corrects section 6 of the spec.)

- [ ] **Step 1: Write `scripts/publish-pages.test.sh`** (plain bash, `set -euo pipefail`, temp bare repo as `PAGES_REMOTE`), asserting: first `put a main` creates the branch with `main/`, `index.html`, `.nojekyll`, `vercel.json`; `put b pr/7` keeps `main/`; `put` again to `main` replaces stale files; branch has exactly 1 commit after each; `SEED_SCREENSHOTS_FROM` seeds once and does not overwrite; `remove pr/7` deletes it; `remove pr/99` exits 0; **race:** two `put`s to different subdirs started in parallel (`&` + `wait`) both land. Run it: FAIL (script missing).
- [ ] **Step 2:** Implement `scripts/publish-pages.sh`; test passes; `shellcheck` it if available.
- [ ] **Step 3: `ci.yml`.** `on: pull_request` and `push: branches: [main]`; top-level `permissions: contents: read`; `concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: ${{ github.event_name == 'pull_request' }} }`. Every job: `actions/checkout@v4`, `actions/setup-node@v4` with `node-version-file: .nvmrc` and `cache: npm`, `npm ci`.
  - `lint`: `npm run lint`.
  - `build`: `npm run build`.
  - `unit`: `npm run test:unit:json`; upload `test-results/vitest.json` as artifact `unit-results` with `if: always()`.
  - `e2e`: cache `~/.cache/ms-playwright` keyed on the installed Playwright version; `npx playwright install --with-deps chromium`; `npx playwright test` (both projects); upload `playwright-report/`, `test-results/playwright.json`, `test-results/screenshots/` as artifact `e2e-results` with `if: always()`.
  - `report`: `needs: [unit, e2e]`, `if: ${{ !cancelled() }}`, `permissions: { contents: write, pull-requests: write }`. Download both artifacts with `continue-on-error: true`. Run the CLI with `REPORT_REF_LABEL` = `main` or `PR #<n>`, `REPORT_SHA` = the PR head SHA or `github.sha`. Append `summary.md` to `$GITHUB_STEP_SUMMARY`. Upload the built folder as artifact `test-report` (always). Then, only when `github.event_name == 'push' || github.event.pull_request.head.repo.full_name == github.repository`: `publish-pages.sh put` to `main` (and `put` the screenshots to `screenshots`) on push, or to `pr/<n>` with `SEED_SCREENSHOTS_FROM` on a PR; then on a PR create or update the single comment carrying the marker `<!-- pomday-test-report -->` via `gh api` (find by marker in the PR's comments; PATCH if found, POST if not) with `summary.md` plus links to `https://giantryansaul.github.io/pomodoro_daily_planner/pr/<n>/` and the run.
- [ ] **Step 4: `pr-report-cleanup.yml`.** `on: pull_request: types: [closed]`; job runs only for same-repo PRs; `permissions: contents: write`; checkout; `scripts/publish-pages.sh remove pr/${{ github.event.pull_request.number }}`.
- [ ] **Step 5: Verify locally.** `npx --yes actionlint` if it runs, otherwise parse both files with a YAML parser; re-read each `if:` for the five Review Focus cases: tests failing (uploads are `if: always()`, report is `!cancelled()`), missing artifact (`continue-on-error` + CLI tolerates absent files), fork PR (publish and comment skipped, artifact still uploaded), closed PR with no folder (remove exits 0).
- [ ] **Step 6:** Commit `ops(all): add CI checks and publish the test report to Pages`.

### Task 9: README and docs

**Files:** Modify `README.md`, `docs/test-plan.md`, `AGENTS.md`. Create `docs/adr/0002-publish-test-report-and-screenshot-to-github-pages.md`.

- [ ] **Step 1: README top**, in order: `# Pom Day`; a line with **[pomday.com](https://pomday.com)** and the one-sentence description; badges (CI: `https://github.com/giantryansaul/pomodoro_daily_planner/actions/workflows/ci.yml/badge.svg?branch=main` linking to the workflow; "test report" linking to the Pages site); the `<picture>` block from spec section 1 verbatim. Then the existing sections, with Stack and Scripts updated (`test:e2e`, `test:e2e:ui`, `screenshot`, `test:report`) and a new "Testing and CI" section: what runs on a PR, where the report lives, how to run each piece locally, first-time `npx playwright install chromium`, and that the screenshot is generated by CI on every change to `main`.
- [ ] **Step 2:** `docs/test-plan.md`: layer 2 is done (dayStore tests exist), layer 4 becomes "automated browser tests" listing the spec files, with the remaining manual checks; acceptance checklist gains `npm run test:e2e`. `AGENTS.md`: one line on running browser tests. ADR 0002 in the style of ADR 0001: decision, why (no bot commits on `main`, no extra Vercel deploys, permanent URL), consequences (image may lag ~10 minutes; `gh-pages` has no history).
- [ ] **Step 3:** `npm run lint && npm run build && npm run test && npm run test:e2e`. All pass.
- [ ] **Step 4:** Commit `docs(all): lead the README with pomday.com and a live screenshot`.

### Task 10: One-time repository setup (each step needs the user's go-ahead)

- [ ] **Step 1:** Push the branch and open the PR (`gh pr create`). Watch the first run; fix what only CI reveals (Linux fonts, missing system libraries, timing).
- [ ] **Step 2:** Once the run has created `gh-pages`: `gh api -X POST repos/giantryansaul/pomodoro_daily_planner/pages -f 'source[branch]=gh-pages' -f 'source[path]=/'`. Confirm the PR report URL and both screenshot URLs return 200, and that the README on the PR branch renders the image.
- [ ] **Step 3:** Confirm Vercel did not try to build `gh-pages` (no failed deployment status on that branch). If it did, tell the user which dashboard setting to change (Project → Settings → Git → Ignored Build Step).
- [ ] **Step 4:** After the user merges and the `main` run is green: create the ruleset.

```bash
gh api -X POST repos/giantryansaul/pomodoro_daily_planner/rulesets --input - <<'JSON'
{ "name": "main: required checks", "target": "branch", "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "rules": [ { "type": "required_status_checks", "parameters": {
    "strict_required_status_checks_policy": false,
    "required_status_checks": [ {"context":"lint"}, {"context":"build"}, {"context":"unit"}, {"context":"e2e"} ] } } ] }
JSON
```

- [ ] **Step 5:** `gh repo edit giantryansaul/pomodoro_daily_planner --homepage https://pomday.com`.
- [ ] **Step 6:** Verify: a throwaway PR shows the four checks as required; the report comment appears; closing it removes `/pr/<n>/`.
