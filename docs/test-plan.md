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

Run via `npm run test` (Vitest). Lives in [`src/planner/placement.test.ts`](../src/planner/placement.test.ts), with `taskPlacement.test.ts` and `nextSlotBand.test.ts` beside it.

- Pomodoros are 25 minutes of focus plus a 5-minute break and start on 5-minute marks.
- A pomodoro that would overlap anything busy lands after it (the spill rule), never over it.
- Pomodoros that would end after the day end are not placed and are counted as unplaced.
- `nextOpenSlot` finds the earliest 30-minute gap from now or the day start, and is `null` when none fits before the day end.
- A task's placement status comes from its focus blocks of any status; the next task is the first with pomodoros off the calendar.

### 2) Storage and dayStore behavior

`src/dayStore.ts` is the only module that mutates `localStorage`. Tests live in `src/dayStore.test.ts` and cover:

- First-run seeding of day boundary defaults and the 4 recurring templates.
- `addTask` leaves the task off the calendar; `placeTask` places only the pomodoros not yet on it, with the spill rule and the day end.
- `unplaceTask` removes planned pomodoros and keeps completed ones.
- Adding or moving an event never moves a task's pomodoros.
- `syncTimeline` drops orphaned blocks and lays out recurring tasks once; reloading a day moves nothing.
- `replaceEvents` deduplicates by `title|start|end`.
- `resetDay` clears completion and the timer and puts every task back on the list; `clearDay` re-materializes recurring from active templates.
- `markBlockCompleted` flips the block and, for a focus block, its source task. A break never changes a task's status.

Use a thin localStorage stub (e.g. `vitest-localstorage-mock` or a hand-rolled in-memory `Storage`) when this layer is added.

### 3) Frontend component tests (deferred)

There is currently no component-test runner configured. When component tests are added, they should cover:

- The page shows the task list, calendar and timer together.
- Planning timer starts paused and supports start, pause, and reset.
- Each task row exposes in-place editing for title and estimated Pomodoros.
- Timeline list renders ordered blocks with readable labels/times.
- Active timer panel reflects running and paused states.
- The drag preview and the note show how many pomodoros won't fit before the day end.
- The next-open-slot band names the first task needing placement and is gone when every task is placed.

### 4) End-to-end smoke (manual)

- A new day lists tasks off the calendar (`Not on calendar`); dragging one onto the calendar shows a preview, and dropping places it.
- Adding a task from an empty slot places it there; pomodoros that would overlap something on the calendar land after it.
- The next-open-slot band sits in the first free 30 minutes after now, names the first unplaced task, and clicking it places that task. With every task placed there is no band.
- Adding an event over a placed task leaves the task where it is and shows the clash.
- **Back to list** takes a task's planned pomodoros off the calendar.
- Reloading the page moves nothing and does not duplicate events.
- Timeline ordering places earlier events and blocks before later ones.
- Refresh during active timer keeps expected active block.
- User can complete recurring checklist and see persisted state after refresh.
- `localStorage` clear returns the app to first-run defaults.

## Acceptance checklist before feature handoff

- [ ] Requirements updated if behavior changed.
- [ ] Unit tests added for new planner or dayStore logic.
- [ ] `npm run lint` and `npm run test` are green.
- [ ] Manual verification notes captured for UI behavior.
- [ ] No data-loss regressions in refresh scenarios.
- [ ] Storage shape changes documented in `docs/architecture.md` and bump `pomDay.schemaVersion` if breaking.
- [ ] Non-goal scope check completed (no unplanned integrations/customizations).
