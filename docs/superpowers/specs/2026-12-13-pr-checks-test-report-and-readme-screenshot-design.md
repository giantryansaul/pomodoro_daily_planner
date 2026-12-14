# PR checks, browser tests, a static test report and a live README screenshot: design

Date: 2026-12-13
Status: approved 2026-12-13

## Intent

Pom Day is public at [pomday.com](https://pomday.com) but the repo does not say so, shows no picture of the app, and has no automated checks: `.github/` does not exist, and the only safety net is running `npm run lint` and `npm run test` by hand. The user wants:

1. The README to lead with pomday.com and a prominent, **always current** screenshot, so a visitor can see what the app is at a glance.
2. Every PR checked automatically: lint, unit tests, and a browser test suite that exercises the app the way a person does.
3. A **human-readable static page** listing every test that ran and whether it passed.

GitHub Actions is the only runner. No other service is added.

## Goals

- README: pomday.com at the very top, then the screenshot, before any other content.
- The screenshot refreshes by itself every time `main` changes, with no commits added to `main`.
- PRs to `main` cannot merge until lint, build, unit tests and browser tests pass.
- A Playwright suite covering the core flows: day start/end times, adding tasks and events, raising and lowering pomodoros, starting/pausing/resetting the timer, taking a break, completing and un-completing work, the options menu, and persistence across reload.
- One static page per run listing every unit and browser test by name with pass/fail and duration. The latest `main` report lives at a permanent URL; every PR gets a comment linking to its own report.
- Everything can be run locally with one npm script per concern.

## Non-goals

- Browsers other than Chromium, and mobile viewports. (Easy to add later as Playwright projects.)
- Visual-regression assertions (pixel-diffing screenshots). The README screenshot is a picture, not a test.
- Coverage thresholds.
- Running tests against Vercel preview deployments.
- Dependabot, commitlint, or any other new tooling.
- Changing app behaviour. The only app-code changes allowed are accessible names needed for tests to find controls (see below).

## Anti-goals (failure even if it "works")

- **Flaky required checks.** A test that depends on the real clock, the runner's timezone, or timing luck would block merges at random. Every browser test runs on a frozen clock in a fixed timezone.
- **Bot commits on `main`**, or anything that re-triggers a Vercel production deploy.
- **Tests that quietly paper over bugs.** If a test reveals behaviour that looks wrong, it is reported to the user, not asserted as correct and not "fixed" as part of this work.
- **A report nobody can read.** Raw JSON or a zip download as the only output does not meet the goal.

## Constraints and facts about today

- Repo is public (`giantryansaul/pomodoro_daily_planner`): Actions minutes and GitHub Pages are free. Pages is currently off; `main` is unprotected.
- Node is pinned by `.nvmrc` (22.18.0) and `engines` (22.x).
- `npm run lint` is clean and `npm run test` passes 114 Vitest tests in 10 files (`src/**/*.test.ts`, node environment).
- Vercel builds **every pushed branch**. A new `gh-pages` branch with no `package.json` would produce a failed Vercel preview on every publish unless it opts out.
- pomday.com redirects to `www.pomday.com`. The GitHub repo's "homepage" field still points at `https://pomodoro-daily-planner.vercel.app`.
- The app reads the real clock: `PLANNER_DATE_ISO` is computed once at module load, and the timer advances by counting 1-second `setInterval` ticks (`src/hooks/useTimerTick.ts`), not by comparing timestamps.
- The "add task / add event" entry point is a popover that appears after **hovering** an empty half-hour slot in the calendar grid (`useEmptySlotPopover`).
- Many row buttons share one accessible name ("Add pomodoro", "Remove task", "Complete"); they are told apart only by which row they sit in. There are no `data-testid`s.
- Three themes exist: `light`, `dark`, `paper`.
- Commit convention: Conventional Commits with a mandatory scope (`ops`, `docs`, `test`, `ui`, ...); see `.cursor/rules/committing-workflow.mdc`. No pushes without the user's confirmation in the session.

## Approaches

### Where the report and screenshot live

1. **GitHub Pages, served from a `gh-pages` branch, with per-PR folders — chosen by the user.** One permanent URL for `main`; each PR gets its own folder and a comment linking to it. Costs: a branch CI writes to, and a cleanup job when PRs close.
2. Pages for `main` only, PR reports as downloadable artifacts. Simpler, but PR results take a download and unzip to read.
3. Artifacts only. Nothing public, never a one-click link.

### How the README screenshot stays current

1. **CI publishes the image to Pages and the README points at that URL — chosen by the user.** `main` history stays clean and nothing re-triggers Vercel. GitHub's image proxy may serve a copy up to about ten minutes old.
2. CI commits the PNG to `main`. Versioned with the code, but adds bot commits and fights the merge gate below.

### Merge gate

1. **Required status checks on `main` — chosen by the user.** Set through a repository ruleset.
2. Advisory checks only.

### How the test list page is produced (my call)

1. **A small dependency-free Node script that reads Vitest's and Playwright's JSON output and writes one static `index.html` — chosen.** One page, one look, both kinds of test, no JavaScript needed to read it. Playwright's own HTML report is published alongside it for digging into a failure (steps, screenshots, traces).
2. Publish Playwright's HTML report and Vitest's HTML report (`@vitest/ui`) side by side. Two different tools to learn, and neither gives one plain list.
3. A third-party reporting service or action (Allure, Currents, etc.). More than this project needs.

## Design

### 1. README

Top of `README.md`, in this order:

1. `# Pom Day`
2. A line carrying **[pomday.com](https://pomday.com)** as the first thing after the title, with the one-sentence description.
3. Badges: CI status for `main`, and a "Test report" link to the Pages report.
4. The screenshot, full width, linking to pomday.com. It uses a `<picture>` element so GitHub shows the light screenshot to light-mode readers and the dark one to dark-mode readers:

   ```html
   <a href="https://pomday.com">
     <picture>
       <source media="(prefers-color-scheme: dark)" srcset="https://giantryansaul.github.io/pomodoro_daily_planner/screenshots/pomday-dark.png">
       <img alt="Pom Day: a day calendar of pomodoro sessions beside a running timer and task list" src="https://giantryansaul.github.io/pomodoro_daily_planner/screenshots/pomday-light.png">
     </picture>
   </a>
   ```

Also: update the Stack and Scripts sections for the new tooling, and add a short "Testing and CI" section (what runs on a PR, where the report is, how to run each piece locally, and that the screenshot is generated, not hand-made).

The GitHub repo "homepage" field is changed to `https://pomday.com` (a repo setting; done once, by hand, with `gh repo edit`).

### 2. Browser tests (Playwright)

**Setup**

- Add `@playwright/test` as a dev dependency. Config in `playwright.config.ts`, tests in `e2e/`.
- Chromium only. Fixed `locale: "en-US"` and `timezoneId: "America/Los_Angeles"` so formatted times are identical everywhere.
- Tests run against the **production build**: Playwright's `webServer` runs `npm run build` then `vite preview` on a fixed port. Locally it reuses a server that is already up.
- Every test installs Playwright's fake clock at a fixed instant (a weekday, 9:00 AM local) **before** the page loads, so "today", the now-line and the timer are deterministic. Because the timer counts interval ticks, time is advanced with `page.clock.runFor(...)`, which fires every tick, not `fastForward(...)`, which does not.
- Each test starts from empty `localStorage` (Playwright's default fresh context), so each begins at first-run defaults.
- CI: 1 retry, trace kept on first retry, screenshot on failure, no video. Reporters: `list`, `html` (never auto-opens), `json`; plus `github` annotations on CI.
- `e2e/` and `playwright.config.ts` are type-checked by `npm run build` (via a tsconfig) and linted by `npm run lint`. Vitest keeps ignoring them (`src/**/*.test.ts` only).
- Shared helpers (open the app on the frozen clock, add a task through the slot popover, add an event, find a row by title) live in `e2e/` and are reused by the screenshot script.

**Finding controls.** Prefer role and accessible name, scoped to the row or calendar block that contains the title. Where a control has no way to be found that way, add an accessible name (`aria-label`, or a labelled region) to the app. `data-testid` only as a last resort. No behaviour, layout or styling changes.

**Scenarios.** Names are indicative; the builder may split or merge, and should read the code to pin down exact expected values. One spec file per group:

| Group | Checks |
| --- | --- |
| First run | Header shows the frozen date and weekday. The four default recurring items (Inbox zero, Read technical post, Exercise, Lunch) are listed. A timeline exists. Timer is idle on the first runnable block. |
| Day times | Changing day start and day end in Options changes the calendar's hour range and replans. Day-end choices are limited to times after day start. The choice survives a reload. |
| Tasks | Hover an empty slot, choose Add task, fill title and pomodoros: the task appears in Today's Tasks and as that many focus sessions on the calendar. Cancel adds nothing. Remove task removes both. Renaming via the calendar's Edit works. "Make recurring" moves it to the recurring rows; "Stop repeating" moves it back. |
| Events | Add an event from a slot with start and end: it appears under Calendar events with its time range and on the calendar; focus sessions do not overlap it. Editing its time works. Remove works. Make recurring / stop repeating works. |
| Pomodoro count | "Add pomodoro" adds a session for that task; "Remove pomodoro" removes one. Add is disabled at 5, remove at 1. Works for recurring task rows too. |
| Timer | Start runs the first block and the label reads "<task> 1 of N". Advancing the clock counts down. Pause freezes the time; Start resumes. Reset returns the block to full length, paused. "Go to next break" switches to a break block. "Skip to next task" moves to the next focus block. Playing a specific block from the calendar makes it active. What happens when a block's time runs out matches the code's current behaviour. Reloading mid-session keeps the active block. |
| Completion | Complete on a task row strikes it through, flips the button to Undo, and marks its calendar sessions done. Undo reverses it. Completing a single session from the calendar works. Completing a recurring item survives reload. |
| Options | Switching theme changes `data-theme` on the page and survives reload. Reset day clears completions and timer progress. Clear day removes one-off tasks and events and keeps recurring items. |
| Conflicts | Creating an overlap shows the conflict banner naming the clash; Regenerate Timeline clears it. |
| Drag and resize | One test dragging a calendar block to a new time, one resizing an event by its handle. If either cannot be made stable on CI it is marked `fixme` with the reason in the test, and the user is told. |
| Persistence | Tasks, events and day bounds are all still there after reload. |

### 3. README screenshot

- A Playwright spec in its own project (`screenshot`), so it shows up separately in the report and never counts as a product test.
- It builds a **demo day through the real UI** using the shared helpers (not by writing `localStorage`, which would break silently when the storage shape changes): a handful of realistically named tasks with varied pomodoro counts, a couple of events, some early work completed, and the timer running part-way through a mid-morning session with the clock frozen there.
- Viewport 1440×900 at 2× device scale. Two shots: `pomday-light.png` and `pomday-dark.png`. The `paper` theme is not shot.
- Runs on every CI run, so a PR's report shows what the README image will become. Only a run on `main` publishes to the stable `/screenshots/` URL.
- `npm run screenshot` produces both files locally into the ignored report folder.

### 4. Test report page

`scripts/build-test-report.mjs` (plain Node, no dependencies):

- **Input:** Vitest JSON (`vitest run --reporter=default --reporter=json --outputFile=...`), Playwright JSON, and run metadata from environment variables (commit SHA, branch or PR number, run URL, timestamp). Either input may be missing (a job failed before producing it); the page then says that section did not run rather than failing.
- **Output:** one self-contained `index.html`:
  - Header: what was tested (branch or PR, short SHA linking to the commit), when, link to the Actions run, and overall totals (passed / failed / skipped, total time).
  - "Unit tests" and "Browser tests" sections, each grouped by file, then by `describe`, listing every test by its full name with a status mark and duration. Failed tests show the error message inline. Retried-then-passed tests are marked flaky.
  - A link to the full Playwright report for step-by-step detail, and the two screenshots.
  - Static HTML and CSS only, readable in light and dark, no JavaScript required.
- **Also writes** a Markdown summary (totals plus any failures) for the Actions run summary and the PR comment.
- The JSON-to-model logic is a pure function with a Vitest test using small fixture files. The Vitest `include` is widened to pick it up.

Local use: `npm run test:report` runs unit and browser tests and builds `test-report/index.html` (git-ignored).

New npm scripts: `test:e2e`, `test:e2e:ui`, `screenshot`, `test:report`.

### 5. CI workflow (`.github/workflows/ci.yml`)

Triggers: `pull_request` and `push` to `main`. No path filters (required checks with path filters leave PRs stuck waiting). A concurrency group per ref cancels superseded PR runs.

Jobs, each with Node from `.nvmrc` and the npm cache:

| Job | Does | Required to merge |
| --- | --- | --- |
| `lint` | `npm run lint` | yes |
| `build` | `npm run build` (type-check + bundle) | yes |
| `unit` | Vitest, uploads JSON result | yes |
| `e2e` | Installs Chromium (cached), runs Playwright including the screenshot project, uploads HTML report, JSON result and screenshots | yes |
| `report` | Runs even when earlier jobs failed. Downloads the results, builds the report page, writes the run summary, publishes to Pages, comments on the PR | no |

`report` is not required: a Pages hiccup must never block a merge.

Workflow permissions default to read-only; only `report` gets `contents: write` and `pull-requests: write`. No `pull_request_target`. For PRs from forks the token is read-only, so `report` skips publishing and commenting and uploads the report as an artifact instead.

First-party actions only (`actions/checkout`, `setup-node`, `cache`, `upload-artifact`, `download-artifact`), pinned to major versions. Publishing and commenting use `git` and the preinstalled `gh` CLI, not third-party actions.

### 6. Publishing to GitHub Pages

Pages serves the `gh-pages` branch root. Site: `https://giantryansaul.github.io/pomodoro_daily_planner/`.

```
/index.html                 redirect to /main/
/main/index.html            test list for the latest main run
/main/e2e/                  Playwright's full HTML report
/pr/<number>/index.html     same, for an open PR
/pr/<number>/e2e/
/screenshots/pomday-light.png
/screenshots/pomday-dark.png
/vercel.json                tells Vercel not to build this branch
/.nojekyll
```

- A `main` run replaces `/main/` and `/screenshots/`. A PR run replaces `/pr/<number>/`. As a bootstrap, a PR run also writes `/screenshots/` if that folder does not exist yet, so the README image is never broken on day one.
- **The branch keeps no history.** Each publish rebuilds the branch as a single commit and force-pushes it, so report files do not pile up in the repo forever. Two publishes can finish at once (two PRs, or a PR and `main`), so each push is conditional on the branch not having moved, and re-fetches and retries if it has. An Actions concurrency group is deliberately not used for this: GitHub keeps only one waiting job per group and cancels the rest, which would drop reports.
- `vercel.json` on `gh-pages` disables Vercel's Git deployment for that branch (`git.deploymentEnabled`). The builder verifies the exact shape against Vercel's current docs; if it cannot be done from a file, the user is told which Vercel dashboard setting to change.
- **PR comment:** one comment per PR, updated in place on each run (found by a hidden marker), with the totals and links to the report and the Actions run.
- **Cleanup:** `.github/workflows/pr-report-cleanup.yml` runs when a PR closes and removes `/pr/<number>/`, using the same publish routine.

### 7. One-time repository setup

Done by hand with `gh`, with the user's go-ahead at the time, in this order:

1. Open the PR. Its first CI run creates `gh-pages`.
2. Turn on Pages for `gh-pages` (root).
3. Merge once green. The `main` run publishes `/main/` and the screenshots.
4. Add a ruleset on `main` requiring `lint`, `build`, `unit` and `e2e`, with "branch must be up to date" off and no reviewer requirement. (Checks must have run once before they can be selected, hence last.) Consequence the user should know: direct pushes to `main` stop working; everything goes through a PR. The ruleset can be disabled in repo settings if CI itself is ever broken.
5. Set the repo homepage to `https://pomday.com`.

### 8. Docs

- `docs/test-plan.md`: layer 2 is no longer "planned" (dayStore tests exist), and layer 4 becomes automated browser tests, with what is still manual.
- `docs/adr/0002-*.md`: short record of "test report and README screenshot are published to GitHub Pages from CI; nothing generated is committed to `main`", and why.
- `AGENTS.md`: one line on how to run the browser tests.
- `.gitignore`: Playwright output folders and `test-report/`.

## Left to the builder

- Exact test names, file split, helper shapes and assertions, after reading the app code.
- Which accessible names to add, kept to the minimum.
- The demo day's exact contents and frozen time, chosen to look good.
- The report page's visual design, within "plain, readable, static".
- Whether `build` and `e2e` share a build artifact or each build their own.
- Internals of the publish routine (shell or Node), as long as it meets section 6.

## Calls I made that the user has not explicitly confirmed

- Chromium only.
- Tests run against the production build, not the dev server.
- Light and dark screenshots via `<picture>`; `paper` not shot.
- Custom report page rather than the tools' own HTML reports alone.
- `gh-pages` keeps no history.
- `report` is not a required check.
- Changing the repo homepage to pomday.com.
- An ADR for the Pages decision.
- Suspected app bugs found by the tests are reported, not fixed here.

## Amendments after review (2026-12-13)

A reviewer read this design against the repository before the build. What changed as a result:

- **Written against a stale checkout.** `main` had just gained calendar file import. The work was cut from current `main`, and calendar import got its own browser-test group (`e2e/calendar-import.spec.ts`).
- **Behaviour that looks wrong.** The required test asserts only the part that works. The part that looks wrong is written as a `test.fixme` describing the expected behaviour, shows in the report as "skipped · known issue", and is listed for the user. Five were found (see the pull request description).
- **Day times.** Changing day start or end does not replan, and the calendar's hour range always stretches to cover blocks already scheduled. The tests assert that, plus Reset day replanning inside the new window.
- **The screenshot spec gates merges.** It runs inside the required `e2e` job. A stale README picture that nobody notices is worse than a failing check.
- **Pages address.** `giantryansaul.github.io/pomodoro_daily_planner` at first redirected to `www.rsaul.com`, a stale custom domain on the account's own Pages repository that GitHub no longer served, so every link was a 404. The stale setting was cleared on 2026-12-14 and the site is now served at the `github.io` address directly.
- **Pages rebuilds.** GitHub documents that pushes made with the workflow token may not trigger a Pages build, so the `report` job also asks for one through the API (`pages: write`).
- **Test server port.** Browser tests use port 4783, never reuse a running server, and check the page title, after another project's dev server on Vite's default port was tested by mistake.
