# Test Plan and Guidelines

## Quality goals

- Planning output is deterministic and constraint-safe.
- Timer behavior is reliable across refresh.
- Daily editing flow reliably saves inputs before timeline generation.
- Core user journey remains stable as features expand.

## Document boundary

- This document defines cross-cutting testing strategy, layers, and handoff tactics.
- Milestone-specific "what must be tested before sign-off" lives in `docs/milestones.md`.
- When milestone requirements change, update `docs/milestones.md` first, then adjust tactics here only if the testing approach changes.

## Test layers

### 1) Unit tests (planner engine)

Run via `npm run test` (Vitest). Lives in [`src/planner.test.ts`](../src/planner.test.ts).

- Schedules focus blocks in priority order.
- Inserts breaks according to 25/5 rules.
- Never overlaps fixed events or timed recurring events.
- Produces overflow results when time is insufficient.
- Handles boundary conditions (small windows, end-of-day, empty task list).
- Custom day planning windows are honored.
- Repeated generation does not duplicate fixed events.

### 2) Storage and dayStore behavior

`src/dayStore.ts` is the only module that mutates `localStorage`. Covered by [`src/dayStore.test.ts`](../src/dayStore.test.ts) (Vitest, with an in-memory `Storage`):

- First-run seeding of day boundary defaults and the 4 recurring templates.
- `replaceTasks` clears `sourceTaskId` from existing timeline blocks.
- `replaceEvents` deduplicates by `title|start|end`.
- `generatePlan` preserves `completed` blocks and only replaces `planned` ones.
- `resetAndGenerate` clears task statuses, recurring completions, and timer state.
- `clearDay` re-materializes recurring from active templates.
- `markBlockCompleted` flips both the block and its source task.

### 3) Frontend component tests (deferred)

There is currently no component-test runner configured. When component tests are added, they should cover:

- Editing workspace shows task, recurring, and event panels together for day setup.
- Planning timer starts paused and supports start, pause, and reset.
- Each task row exposes in-place editing for title and estimated Pomodoros.
- Edit Timeline for Day returns from timeline mode to the editing workspace.
- Timeline list renders ordered blocks with readable labels/times.
- Active timer panel reflects running and paused states.
- Overflow warnings appear when unscheduled tasks exist.

### 4) Browser tests (automated)

Run via `npm run test:e2e` (Playwright, Chromium). Specs live in [`e2e/`](../e2e/), one file per area, and run against the production build.

| Spec | Covers |
| --- | --- |
| `first-run.spec.ts` | Date header, the four default recurring items, a generated timeline, idle timer. |
| `day-times.spec.ts` | Day start and end in Options, the calendar's hour range, Reset day replanning, persistence. |
| `tasks.spec.ts` | Add from an empty slot, cancel, remove, rename, make recurring and back. |
| `events.spec.ts` | Add, default length, scheduling around events, edit times, remove, make recurring and back. |
| `pomodoro-count.spec.ts` | Add and remove pomodoros, the 1 and 5 limits, recurring rows, persistence. |
| `timer.spec.ts` | Start, countdown, pause, resume, reset, next break, skip, play from the calendar, reload, slowed background ticks, edits to the day leaving a running timer alone. |
| `completion.spec.ts` | Complete and undo from the list and the calendar, the timer moving on, persistence. |
| `conflicts.spec.ts` | The conflict banner, marked blocks, Regenerate Timeline. |
| `drag-resize.spec.ts` | Dragging an event to a new time, resizing by its bottom edge. |
| `options.spec.ts` | Themes, closing the panel, Reset day, Clear day. |
| `calendar-import.spec.ts` | Importing an `.ics`, locked imported events, re-import, remove, bad files. |
| `persistence.spec.ts` | Reload keeps tasks and events; a new browser profile starts from defaults. |

Rules for these tests:

- **Held clock.** `openApp` (in `e2e/support/app.ts`) starts every test at Monday 15 June 2026, 9:00 AM Pacific and holds the clock there. Move time with `advance(page, seconds)`. The browser's locale and timezone are fixed in `playwright.config.ts`.
- **Find things the way a person does:** by role and accessible name, scoped to the row or calendar block with the title. Add an accessible name to the app rather than a test id.
- **Each test starts from first-run defaults** (a fresh browser profile).
- **Behaviour that looks wrong is not asserted as correct.** Write the test for what should happen, mark it `test.fixme` with a comment saying what happens today, and raise it. The report lists these as "skipped · known issue".

`e2e/readme-screenshot.spec.ts` is not a product test: it builds the demo day for the README screenshot. It runs in CI's `e2e` job, so a change that breaks it blocks the merge instead of leaving a stale picture.

Still manual:

- How the app looks: layout, spacing and colour in each theme.
- Real Google Calendar exports (the automated test uses a small hand-written `.ics`).
- Browsers other than Chromium, and small screens.

## Acceptance checklist before feature handoff

- [ ] Requirements updated if behavior changed.
- [ ] Unit tests added for new planner or dayStore logic.
- [ ] `npm run lint`, `npm run test` and `npm run test:e2e` are green.
- [ ] Browser tests added or updated for changed UI behavior.
- [ ] Manual verification notes captured for UI behavior.
- [ ] No data-loss regressions in refresh scenarios.
- [ ] Storage shape changes documented in `docs/architecture.md` and bump `pomDay.schemaVersion` if breaking.
- [ ] Non-goal scope check completed (no unplanned integrations/customizations).
