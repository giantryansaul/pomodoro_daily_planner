# Test Plan and Guidelines

## Quality goals

- Placement is deterministic and constraint-safe.
- Timer behavior is reliable across refresh.
- Placing a task is predictable, and nothing but the user moves it.
- Core user journey remains stable as features expand.

## Document boundary

- This document defines cross-cutting testing strategy, layers, and handoff tactics.
- Milestone-specific "what must be tested before sign-off" lives in `docs/milestones.md`.
- When milestone requirements change, update `docs/milestones.md` first, then adjust tactics here only if the testing approach changes.

## Test layers

### 1) Unit tests (placement rule)

Run via `npm run test` (Vitest). Lives in [`src/planner/placement.test.ts`](../src/planner/placement.test.ts), with `taskPlacement.test.ts`, `nextSlotBand.test.ts` and `overlaps.test.ts` beside it.

- Pomodoros are 25 minutes of focus plus a 5-minute break and start on 5-minute marks.
- A pomodoro that would overlap anything busy lands after it (the spill rule), never over it.
- Pomodoros that would end after the day end are not placed and are counted as unplaced.
- `nextOpenSlot` finds the earliest 30-minute gap from now or the day start, and is `null` when none fits before the day end.
- `overlappingTasks` lists each overlapping task once, with the free time it could move to and whether it can leave the calendar.
- A task's placement status comes from its focus blocks of any status; the next task is the first with pomodoros off the calendar.

### 2) Storage and dayStore behavior

`src/dayStore.ts` is the only module that mutates `localStorage`. Covered by [`src/dayStore.test.ts`](../src/dayStore.test.ts) (Vitest, with an in-memory `Storage`):

- First-run seeding of day boundary defaults and the 4 recurring templates.
- `addTask` leaves the task off the calendar; `placeTask` places only the pomodoros not yet on it, with the spill rule and the day end.
- `unplaceTask` removes planned pomodoros and keeps completed ones.
- `moveFocusSessions` moves several pomodoros, each with its own break, or changes nothing if any move is invalid.
- Adding or moving an event never moves a task's pomodoros.
- `syncTimeline` drops orphaned blocks and lays out recurring tasks once; reloading a day moves nothing.
- `replaceEvents` deduplicates by `title|start|end`.
- `resetDay` clears completion and the timer and puts every task back on the list; `clearDay` re-materializes recurring from active templates.
- `markBlockCompleted` flips the block and, for a focus block, its source task. A break never changes a task's status.

### 3) Frontend component tests (deferred)

There is currently no component-test runner configured. When component tests are added, they should cover:

- The page shows the task list, calendar and timer together.
- Planning timer starts paused and supports start, pause, and reset.
- Each task row exposes in-place editing for title and estimated Pomodoros.
- Timeline list renders ordered blocks with readable labels/times.
- Active timer panel reflects running and paused states.
- The drag preview and the note show how many pomodoros won't fit before the day end.
- The next-open-slot band names the first task needing placement and is gone when every task is placed.

### 4) Browser tests (automated)

Run via `npm run test:e2e` (Playwright, Chromium). Specs live in [`e2e/`](../e2e/), one file per area, and run against the production build.

| Spec | Covers |
| --- | --- |
| `first-run.spec.ts` | Date header, the four default recurring items, recurring items already on the calendar, idle timer. |
| `header.spec.ts` | The GitHub icon opening the public repo in a new tab. |
| `day-times.spec.ts` | Day start and end in Options, the calendar's hour range, Reset day returning tasks to the list, persistence. |
| `tasks.spec.ts` | Add from an empty slot, cancel, remove, rename, make recurring and back. |
| `events.spec.ts` | Add, default length, scheduling around events, edit times, remove, make recurring and back. |
| `placement.spec.ts` | Adding from the list, dragging onto the calendar with a preview, pomodoros landing after an event, the next-open-slot band, Back to list. |
| `pomodoro-count.spec.ts` | Add and remove pomodoros, what is left to place, the 1 and 5 limits, recurring rows, persistence. |
| `timer.spec.ts` | Start, countdown, pause, resume, reset, next break, skip, play from the calendar, moving on when the time runs out (also after sleep or with the page closed), reload, slowed background ticks, edits to the day leaving a running timer alone. |
| `notifications.spec.ts` | One notification when a pomodoro or break runs out, pauses, reload, hidden tabs, sleep, asking for permission, browsers without notifications. |
| `completion.spec.ts` | Complete and undo from the list and the calendar, the timer moving on, persistence. |
| `conflicts.spec.ts` | The overlap message, red outlines, room for the task's name side by side, moving a task to free time, removing it from the calendar, overlaps left for the person to fix. |
| `drag-resize.spec.ts` | Dragging an event to a new time, five-minute marks, resizing by its bottom edge. |
| `small-screens.spec.ts` | Phone widths from 360 to 430px: no sideways scrolling, every button inside its block and clear of the name, the "More actions" menu for buttons that do not fit. |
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

- How a notification looks and sounds on the desktop, and the browser's own permission prompt (the automated tests stand in for both).
- How the app looks: layout, spacing and colour in each theme.
- Real Google Calendar exports (the automated test uses a small hand-written `.ics`).
- Browsers other than Chromium, and real phones (the automated tests emulate one in Chromium).

## Acceptance checklist before feature handoff

- [ ] Requirements updated if behavior changed.
- [ ] Unit tests added for new planner or dayStore logic.
- [ ] `npm run lint`, `npm run test` and `npm run test:e2e` are green.
- [ ] Browser tests added or updated for changed UI behavior.
- [ ] Manual verification notes captured for UI behavior.
- [ ] No data-loss regressions in refresh scenarios.
- [ ] Storage shape changes documented in `docs/architecture.md` and bump `pomDay.schemaVersion` if breaking.
- [ ] Non-goal scope check completed (no unplanned integrations/customizations).
