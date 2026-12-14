# Manual Task Placement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The user lists tasks with pomodoro estimates and places them on the calendar by dragging, with a live preview and the spill rule. Nothing is placed or moved automatically.

**Architecture:**
- **One pure placement rule:** `src/planner/placement.ts` holds the rule that turns a start time, a pomodoro count and the calendar's busy time into pomodoro positions. The drag preview, the drop, the next-open-slot band and the recurring layout all call it.
- **No more re-planning:** the store's whole-day re-plan (`generateAndPersist` + `generatePlan`) is replaced by `syncTimeline`. That only reconciles event blocks and recurring items, and never touches a task's pomodoros.
- **UI:** reuses the existing pointer-event drag pattern.

**Tech Stack:** React 19, TypeScript 5.8, Vite 5, Vitest 3 (node environment, `src/**/*.test.ts` only, no render tests), lucide-react icons, `localStorage` through `src/dayStore.ts`.

**Spec:** `docs/superpowers/specs/2026-12-13-manual-task-placement-design.md`. Read it alongside this plan.

## Global Constraints

- Node via nvm: run `. ~/.nvm/nvm.sh && nvm use` before any `npm` or `npx` command.
- Only `src/dayStore.ts` (through `src/storage/local.ts`) touches `localStorage`.
- A pomodoro is 25 minutes of focus plus a 5-minute break, 30 minutes in all. A pomodoro needs 30 free minutes to be placed.
- Task estimates stay between `MIN_POMODORO` (1) and `MAX_POMODORO` (5) from `src/planner/constants.ts`.
- All positions are on 5-minute marks: drops, moves, resizes and the start of the next open slot.
- Saved days need no migration step. Fix-ups happen in `syncTimeline` when a day loads.
- Today only. There's no day navigation; the date stays `PLANNER_DATE_ISO`.
- New colours need a value in all three themes in `src/index.css`: `:root` (Light), `:root[data-theme="dark"]` and `:root[data-theme="paper"]`.
- **Anti-goal:** no action other than the user's own drag, click-to-place, "Back to list" or delete may change where a task's pomodoros sit.
- **Exact copy:**
  - `Not on calendar`
  - `${placed} of ${total} on calendar`
  - `Back to list`
  - `Put it on the calendar first`
  - `Next open slot · ${title}`
  - `${n} won't fit before ${formatTime(dayEndIso)}`
  - `Imported from your calendar file` (the existing tooltip)
- Commits follow the repo's conventional style (`feat(planner): …`, `fix(ui): …`) with no attribution lines.
- After each task: `npx vitest run` passes, `npm run lint` is clean and `npm run build` succeeds.

## Review Focus

1. **Saved days from before this change:** their breaks have `sourceTaskId: null`, and their tasks were placed automatically. Tasks must stay where they are, and deleting a task must take its breaks with it. Pinned in Task 2: `syncTimeline adopts legacy breaks`.
2. **The timer on a pomodoro that leaves the calendar** through Back to list, −1 or delete must reset, not keep a dead `activeBlockId`. Pinned in Task 2 (`unplaceTask resets the timer`) and Task 3 (`decrement resets the timer on the removed pomodoro`).
3. **A drop at or after the day end, or a day end that has already passed:** nothing is placed, every pomodoro stays in the list, the preview note counts them all, and there's no next open slot. Pinned in Task 1 (`places nothing at or after the day end`, `returns null when the day is over`).
4. **An import or a new event on top of a placed task:** the task doesn't move and the clash shows. Pinned in Task 2 (`adding an event over a placed task leaves the task where it is`, `importing leaves placed tasks where they are`).
5. **Editing a recurring task's time after some of its pomodoros are done:** completed pomodoros stay, and only planned ones are laid out again. Pinned in Task 3 (`changing a recurring time keeps completed pomodoros`).

---

### Task 1: The placement rule

**Files:**
- Create: `src/planner/placement.ts`
- Test: `src/planner/placement.test.ts`

**Interfaces:**
- Produces:
  - `FOCUS_MINUTES = 25`, `BREAK_MINUTES = 5`, `FOCUS_SESSION_MINUTES = 30`. These move here from `src/planner.ts`, which Task 2 deletes.
  - `type BusyRange = { startMs: number; endMs: number }`
  - `type PlacedPomodoro = { focusStartMs: number; focusEndMs: number; breakEndMs: number }`
  - `roundToFiveMinutes(ms: number): number`: the nearest 5-minute mark.
  - `ceilToFiveMinutes(ms: number): number`: the next 5-minute mark, or `ms` itself when it is already on one.
  - `placePomodoros(input: { startMs: number; count: number; busy: BusyRange[]; dayEndMs: number }): { placed: PlacedPomodoro[]; unplacedCount: number }`
  - `busyRangesFromTimeline(blocks: ScheduleBlock[], excludeBlockIds?: ReadonlySet<string>): BusyRange[]`: every block (focus, break, fixed_event, recurring_event, any status) as a range, minus the excluded ids.
  - `nextOpenSlot(input: { nowMs: number; dayStartMs: number; dayEndMs: number; busy: BusyRange[] }): { startMs: number; endMs: number } | null`
  - `focusAndBreakBlocks(placed: PlacedPomodoro[], source: { dayPlanId: string; label: string; sourceTaskId: string | null; sourceDailyRecurringId: string | null }): ScheduleBlock[]`: one `focus` and one `break` block per pomodoro, both `status: "planned"`, **both carrying the same `sourceTaskId` and `sourceDailyRecurringId`**, the break labelled `"Break"`, `sequenceIndex: 0`, ids from `crypto.randomUUID()`.

- [ ] **Step 1: Write the failing tests** in `src/planner/placement.test.ts`. Use local times built with `new Date("2026-12-13T10:00:00").getTime()`, a helper `at("10:00")` and `process.env.TZ = "America/Los_Angeles"` at the top.
  - `the user's example: 3 pomodoros around a one-hour event`: start 10:00, busy 10:30–11:30, day end 22:00. Focus starts are `[10:00, 11:30, 12:00]` and `unplacedCount` is 0.
  - `dropping inside an event starts after it`: start 10:15, busy 10:00–11:00, count 1. The focus starts at 11:00.
  - `skips a gap shorter than 30 minutes`: start 10:00, busy 10:20–10:40, count 1. The focus starts at 10:40.
  - `places back to back with no gaps`: start 09:00, count 2, no busy time. Focus starts `[09:00, 09:30]`, breaks end `[09:30, 10:00]`, and each `focusEndMs` is the focus start + 25 minutes.
  - `stops at the day end`: start 21:00, day end 22:00, count 3. Two placed, `unplacedCount` 1.
  - `places nothing at or after the day end`: start 22:00, day end 22:00, count 2. Zero placed, `unplacedCount` 2.
  - `rounds the start to 5 minutes`: start 10:02 gives 10:00, and 10:03 gives 10:05.
  - `ceilToFiveMinutes` keeps 10:05, and turns 10:05:01 into 10:10.
  - `nextOpenSlot finds the first 30-minute gap from now`: now 10:02, day 07:00–22:00, busy 10:00–10:20 and 10:40–12:00. The gap 10:20–10:40 is too short, so the result is `{ start: 12:00, end: 22:00 }`.
  - `nextOpenSlot starts at the day start when now is earlier`: now 06:00, day start 07:00, no busy time. The start is 07:00.
  - `nextOpenSlot returns null when the day is over`: now 22:10, day end 22:00.
  - `busyRangesFromTimeline excludes the given ids`.
  - `focusAndBreakBlocks gives the break the pomodoro's source ids`.
- [ ] **Step 2: Run** `npx vitest run src/planner/placement.test.ts`. It is expected to FAIL (the module isn't found).
- [ ] **Step 3: Implement `src/planner/placement.ts`.** `placePomodoros` works like this: round the start, then for each pomodoro jump the cursor to the end of any busy range that overlaps `[cursor, cursor + 30 min)` until none does. Stop when `cursor + 30 min > dayEndMs`. Otherwise place the pomodoro and move the cursor to its break end. Each placed pomodoro also counts as busy for the next one. `nextOpenSlot` starts at `max(ceilToFiveMinutes(nowMs), dayStartMs)` and returns the first free stretch of at least 30 minutes, ending at the next busy start or the day end.
- [ ] **Step 4: Run** `npx vitest run src/planner/placement.test.ts`. It is expected to PASS.
- [ ] **Step 5: Commit** `feat(planner): add the pomodoro placement rule`.

### Task 2: Stop re-planning; place and unplace tasks in the store

**Files:**
- Modify: `src/dayStore.ts`, `src/types.ts`, `src/hooks/usePlannerDayState.ts`, `src/hooks/useDayBootstrap.ts`, `src/hooks/useTimelineActions.ts`, `src/hooks/useCalendarImport.ts`, `src/planner/ConflictBanner.tsx`, `src/App.tsx`, `src/calendarImport/importFlow.ts` (if it references `PlannerResult`)
- Delete: `src/planner.ts`, `src/planner.test.ts`. Port the recurring-slide cases from `describe("generatePlan: recurring task windows vs events")` into `src/dayStore.test.ts` as `syncTimeline` cases.
- Modify docs: `docs/planner-engine.md` (rewrite it around the placement rule and `syncTimeline`), `GLOSSARY.md` (change the opening line so it says the user places tasks, and add **Placed task** and **Next open slot**)
- Test: `src/dayStore.test.ts`

**Interfaces:**
- Consumes (Task 1): `placePomodoros`, `busyRangesFromTimeline`, `focusAndBreakBlocks`, `FOCUS_SESSION_MINUTES`.
- Produces (dayStore):
  - `addTask(dateIso: string, input: TaskInput): Promise<{ ok: boolean; taskId?: string }>`: adds the task to the bottom of the list (`priorityRank` = max + 1), off the calendar. A blank title gives `ok: false`.
  - `placeTask(dateIso: string, taskId: string, startTimeIso: string, dayEndTimeHhmm: string): Promise<{ ok: boolean; placedCount: number; unplacedCount: number }>`: places `max(1, estimate)` minus the task's focus blocks (any status) with `placePomodoros`. `busy` is the whole timeline, and the day end is today at `dayEndTimeHhmm`. A completed task gives `ok: false`.
  - `unplaceTask(dateIso: string, taskId: string): Promise<{ ok: boolean }>`: removes the task's **planned** focus and break blocks, keeps completed ones, and resets the timer if it was on one of them.
  - `appendTaskWithPreferredStart(dateIso, input: TaskInput, preferredStartHhmm: string, dayEndTimeHhmm: string): Promise<{ ok: boolean; taskId?: string }>`: `addTask` then `placeTask` at the slot start.
  - `appendFixedEvent(dateIso: string, input: EventInput): Promise<{ ok: boolean }>`: replaces `appendFixedEventAndGeneratePlan`.
  - `syncDay(dateIso: string): Promise<void>`: runs `syncTimeline` and saves.
  - `resetDay(dateIso: string): Promise<void>`: replaces `resetAndGenerate`. It clears the timeline, completion and the timer, then runs `syncTimeline`.
  - **Removed:** `generatePlan`, `regenerateTimeline`, `resetAndGenerate`, the `plannerWindow` parameter, and every `result?: PlannerResult` return value. That covers `promoteTaskToRecurringTemplate`, `promoteFixedEventToRecurringTemplate`, `removeTaskById`, `removeFixedEventById`, `demoteRecurringTaskToOneOff`, `demoteRecurringCalendarToOneOff`, `createRecurringTemplateForDay`, `importCalendarEvents`, `applyPendingImport` and `removeImportedEvents`, which now return `{ ok: boolean }` or `void`. `PlannerResult` and `UnscheduledTask` leave `src/types.ts`.
  - **Internal** `syncTimeline(bundle: DayBundle): void`, run by every mutating method in place of `generateAndPersist`:
    1. **Adopt legacy breaks:** a `break` with no source ids that starts at a focus block's end takes that focus block's `sourceTaskId` and `sourceDailyRecurringId`.
    2. **Drop orphans:** remove a planned break that has no focus block of the same source ending at its start, and remove focus and break blocks whose task or daily recurring item no longer exists.
    3. **Fixed events:** each `fixedEvents` entry has exactly one `fixed_event` block. An existing block takes the event's title and times, and keeps its status. A missing one is created, and blocks whose event is gone are removed.
    4. **Recurring calendar events:** each `calendar_event` daily item with times has one `recurring_event` block. An existing block is kept as it is, a missing one is created, and blocks whose item is gone are removed.
    5. **Recurring tasks:** a daily item of kind `task` with a start time and **no** blocks on the timeline is laid out with `placePomodoros(start = item time, count = item estimate, busy = whole timeline, dayEndMs = Infinity)` and `focusAndBreakBlocks`.
    6. **Task pomodoros:** never moved.
    7. **The timer:** if any block it removes is the timer's `activeBlockId`, the timer resets (`clearTimerIfActiveBlockInSet`).
  - **`clearDay`** keeps its current behaviour, then runs `syncTimeline`, so imported events and recurring items are back on the calendar straight away.
  - `PlannerWindowInput` stays only where a day end is needed (`placeTask`, `appendTaskWithPreferredStart`), as `dayEndTimeHhmm: string`.
- Produces (UI):
  - `usePlannerDayState` loses `unscheduledCount`, `setUnscheduledCount` and `regenerateTimeline`. `resetDay` calls `dayStore.resetDay`. Changing the day start or end only saves the defaults; nothing re-plans.
  - `useDayBootstrap` calls `dayStore.syncDay(dateIso)` after `applyPendingImport`, instead of `generatePlan` when the timeline is empty.
  - `ConflictBanner` loses its `onRegenerate` prop and its Regenerate button.
  - `App` drops the "tasks could not be fully scheduled" warning.

- [ ] **Step 1: Rewrite `src/dayStore.test.ts` around placement.**
  - **Replace the helper** `planWithTasks()` with `addTask` plus `placeTask` at `2026-11-28T09:00:00`, using `WINDOW.dayEndTimeHhmm`.
  - **Delete** the `describe("dayStore.regenerateTimeline")` cases that assert re-packing.
  - **Keep** the import, clear-day and storage cases, adjusted to the new signatures.
  - **Add:**
    - `addTask puts a new task at the bottom, off the calendar`: no blocks have that `sourceTaskId`.
    - `placeTask follows the spill rule`: event 09:30–10:30 and a 3-pomodoro task placed at 09:00 give focus starts `[09:00, 10:30, 11:00]`.
    - `placeTask places only the remaining pomodoros`: place 3 with day end 10:00, so 2 are placed. Extend the day end to 19:00 and place again: 1 more, and the total is 3.
    - `unplaceTask keeps completed pomodoros and removes planned ones with their breaks`.
    - `unplaceTask resets the timer when it was on a removed pomodoro`.
    - `adding an event over a placed task leaves the task where it is`: the focus start times are unchanged after `appendFixedEvent` over them.
    - `importing leaves placed tasks where they are`: the same check after `importCalendarEvents`.
    - `removing a task removes its breaks too`.
    - `syncTimeline adopts legacy breaks`: write a bundle straight into storage whose break has `sourceTaskId: null` and is adjacent to a task focus block. After `syncDay`, `removeTaskById` leaves no break behind.
    - `a recurring task is laid out at its time once, sliding past events`: this is a port of the planner case. Adding a task over it later doesn't move it.
    - `resetDay sends tasks back to the list and lays recurring tasks out at their time again`.
    - `changing the day end does not move anything`: `setDayBoundaryDefaults`, then `syncDay`. The blocks are unchanged.
- [ ] **Step 2: Run** `npx vitest run src/dayStore.test.ts`. It is expected to FAIL (the new methods are missing).
- [ ] **Step 3: Implement the store changes** above. Delete `generateAndPersist`, `blocksKeptAcrossReplan`, `replacePlannedTimeline`, `plannedFocusStartsByTaskId`, `dailyRecurringToFixedEvent` (if it is unused once the layout uses `placePomodoros`), and `src/planner.ts` and its test.
- [ ] **Step 4: Update the callers** listed under Files to the new signatures, and remove the warning and the Regenerate button. `submitCalendarSlotTask` passes `dayEndTime`.
- [ ] **Step 5: Update the docs:** rewrite `docs/planner-engine.md` and change `GLOSSARY.md`.
- [ ] **Step 6: Run** `npx vitest run && npm run lint && npm run build`. It is expected to PASS with no TypeScript errors.
- [ ] **Step 7: Commit** `feat(store): place tasks by hand and stop re-planning the day`.

### Task 3: Completion, estimates and recurring edits without moving anything

**Files:**
- Modify: `src/dayStore.ts`, `src/hooks/useTimelineActions.ts`
- Test: `src/dayStore.test.ts`

**Interfaces:**
- Consumes (Task 2): `syncTimeline`, `placePomodoros`, `focusAndBreakBlocks`.
- Produces (changed behaviour, same signatures unless shown):
  - **`markBlockCompleted`:** for a task focus block, completes that block only. The task becomes `completed` when its completed focus blocks reach `max(1, estimate)`. Recurring and event behaviour is unchanged.
  - **`revertBlockCompletion`:** unchanged, so the task goes back to `pending`.
  - **`adjustTaskEstimatedPomodoros(dateIso: string, taskId: string, delta: number): Promise<{ ok: boolean }>`** (no window):
    - **+1** only raises the estimate (max 5).
    - **−1** lowers the estimate (min 1). If the task then has more focus blocks than its estimate, its **latest planned** focus block and its break are removed, and the timer resets if it was on them.
    - **Never below the completed count:** −1 is refused with `ok: false` when it would take the estimate below the number of completed focus blocks.
  - **Recurring task estimates** (`updateRecurring` with `estimatedPomodoros`): `syncTimeline` reconciles the count.
    - **Fewer blocks than the estimate:** the missing pomodoros are placed with `placePomodoros(start = the item's last block end, busy = the timeline, dayEndMs = Infinity)`.
    - **More blocks:** its latest planned pomodoros are removed.
  - **Recurring task time change** (`updateRecurring` with a different `startTimeHhmm` on a `task` item): its **planned** blocks are removed first, so `syncTimeline` lays it out again at the new time. Completed blocks stay.
  - **`useTimelineActions`:** `commitRecurringPomodorosCount` stops calling `generatePlan` and refreshes after `updateRecurring`.

- [ ] **Step 1: Write the failing tests:**
  - `finishing one pomodoro of three leaves the task pending`.
  - `finishing the last pomodoro completes the task`.
  - `undoing a pomodoro makes the task pending again`.
  - `increment adds an unplaced pomodoro and changes no block`: the timeline JSON is equal before and after.
  - `decrement takes away an unplaced pomodoro first`: 3 estimated with 2 placed goes to 2 estimated with 2 placed, and no block changes.
  - `decrement removes the latest planned pomodoro when all are placed`.
  - `decrement resets the timer on the removed pomodoro`.
  - `decrement never goes below the completed count`.
  - `a recurring +1 adds a pomodoro straight after its last one, past an event`.
  - `changing a recurring time keeps completed pomodoros`.
- [ ] **Step 2: Run** `npx vitest run src/dayStore.test.ts`. It is expected to FAIL.
- [ ] **Step 3: Implement** the behaviour above.
- [ ] **Step 4: Run** `npx vitest run && npm run lint && npm run build`. It is expected to PASS.
- [ ] **Step 5: Commit** `feat(store): complete and resize tasks without moving them`.

### Task 4: 5-minute moves and resizes; live time while dragging

**Files:**
- Modify: `src/planner/calendarItemLayout.ts`, `src/planner/DayCalendar.tsx`, `src/planner/dayCalendar/useCalendarMoveDrag.ts`, `src/hooks/useTimelineActions.ts`, `src/planner/calendar.ts`
- Test: `src/planner/calendar.test.ts` (or a new `src/planner/calendarItemLayout.test.ts`)

**Interfaces:**
- Consumes (Task 1): `roundToFiveMinutes`.
- Produces:
  - `movedStartIso(blockStartIso: string, deltaMinutes: number): string`: `roundToFiveMinutes(start + delta)`, as an ISO string. Both the preview and `commitCalendarMove` use it; `snapMinutesToNearestSlot` is no longer called there. Delete it if nothing else uses it.
  - `clampResizeEndIso(startIso: string, candidateEndIso: string): string`: the candidate rounded to 5 minutes, at least `MIN_EVENT_DURATION_MIN` (30) after the start, and no later than the current upper bound (the last `eventEndTimeOptions` value).
  - `previewTimeRange(item: CalendarItem, move: CalendarMoveDragState, resize: CalendarResizeState): { startIso: string; endIso: string }`:
    - **No drag:** the saved `block.startTimeIso` and `block.endTimeIso`.
    - **Moving this item:** both shifted to `movedStartIso`.
    - **Resizing this item:** the saved start and `resize.previewEndIso`.
  - `DayCalendar` renders `formatTime(previewTimeRange(...).startIso) - formatTime(...endIso)` in the block's time label, and keeps the break time inline beside it.

- [ ] **Step 1: Write the failing tests:**
  - `movedStartIso keeps 5-minute positions`: 10:00 + 25 gives 10:25, not 10:30.
  - `movedStartIso puts an odd start on the 5-minute grid`: 10:03 + 5 gives 10:10.
  - `clampResizeEndIso rounds to 5 minutes`: start 09:00, candidate 10:07, result 10:05.
  - `clampResizeEndIso keeps 30 minutes minimum`: candidate 09:10 gives 09:30.
  - `previewTimeRange shows the moved times while dragging`: a focus block 10:00–10:25 with delta 15 gives 10:15–10:40.
  - `previewTimeRange shows the preview end while resizing`.
- [ ] **Step 2: Run** `npx vitest run src/planner`. It is expected to FAIL.
- [ ] **Step 3: Implement** the helpers and wire them into `DayCalendar` and `commitCalendarMove`.
- [ ] **Step 4: Run** `npx vitest run && npm run lint && npm run build`. It is expected to PASS.
- [ ] **Step 5: Commit** `fix(ui): move and resize on 5-minute marks and show the time while dragging`.

### Task 5: Imported events look different

**Files:**
- Modify: `src/index.css`, `src/planner/DayCalendar.tsx`

**Interfaces:**
- Produces:
  - **CSS variables** `--timeline-imported-bg` and `--timeline-imported-border` in all three themes. Each is a shade near `--timeline-calendar-bg` and `--timeline-calendar-border` but clearly different side by side.
  - **`.calendar-block-event.calendar-block-imported`** uses them in place of the dashed left border.
  - **Icon:** imported blocks show `CalendarArrowDown` from `lucide-react` (size 14, `aria-label="Imported"`) after the existing `CalendarDays` icon. The `title` tooltip stays.

- [ ] **Step 1: Implement** the CSS variables, the rule and the icon.
- [ ] **Step 2: Run** `npm run lint && npm run build`. It is expected to PASS.
- [ ] **Step 3: Browser check.** Run `npx vite --port 5199`, import a synthetic two-event `.ics` and add one event by hand. In Light, Dark and Paper, the imported block has the different colour and both icons; the hand-added one doesn't.
- [ ] **Step 4: Commit** `feat(ui): give imported events their own colour and icon`.

### Task 6: Task list: add from the list, placement marker, Back to list

**Files:**
- Create: `src/planner/taskPlacement.ts`, `src/planner/taskPlacement.test.ts`, `src/planner/timerColumn/AddTaskForm.tsx`
- Modify: `src/planner/TimerColumn.tsx`, `src/planner/DayCalendar.tsx`, `src/hooks/useTimelineActions.ts`, `src/App.tsx`, `src/index.css`

**Interfaces:**
- Consumes (Task 2): `dayStore.addTask` and `dayStore.unplaceTask`.
- Produces:
  - `type PlacementState = "not_placed" | "partial" | "placed" | "completed"`
  - `taskPlacementStatus(task: { estimatedPomodoros?: number | null; status?: TaskStatus }, focusBlockCount: number): { state: PlacementState; placed: number; total: number }`, where `total = max(1, estimate)` and `placed = min(focusBlockCount, total)`.
  - `placementLabel(status: { state: PlacementState; placed: number; total: number }): string | null`: `"Not on calendar"`, `"2 of 3 on calendar"`, or `null` when the task is placed or completed.
  - `focusBlockCountsByTaskId(timeline: ScheduleBlock[]): Map<string, number>`: counts focus blocks of any status, by `sourceTaskId`, leaving out recurring ones.
  - `firstTaskWithRoom(tasks: TaskInput[], counts: Map<string, number>): TaskInput | null`: in list order, the first task in a `not_placed` or `partial` state. Task 8 uses it.
  - `<AddTaskForm onAdd={(title: string, pomodoros: number) => void} />`: a title input, a pomodoro stepper (1–5, default 1, resets after each add) and an add button. Enter submits, and a blank title does nothing.
  - **New `TimerColumnTaskActions` members:**
    - `onAddTask(title: string, pomodoros: number): void`, which calls `dayStore.addTask` then refreshes the tasks.
    - `onMoveTaskBackToList(taskId: string): void`, which calls `dayStore.unplaceTask` then refreshes the timeline and the timer.
  - **TimerColumn row:**
    - **Marker:** a ring icon plus the `placementLabel` text when the label isn't null.
    - **Grip handle:** shown when the state is `not_placed` or `partial`, as `<span className="task-drag-handle" aria-label="Drag to calendar">` with lucide `GripVertical`. Task 7 wires it up.
    - **"Make recurring":** disabled with `title="Put it on the calendar first"` when `placed === 0`.
    - **Recurring rows** get no marker and no handle.
  - **DayCalendar:** a focus block with a `sourceTaskId` and no `sourceDailyRecurringId` gets an icon button `ariaLabel="Back to list"` (lucide `Undo2`) that calls `onMoveTaskBackToList`. It is a new `DayCalendarActions` member, `onMoveTaskBackToList(taskId: string): void`.

- [ ] **Step 1: Write the failing tests** in `taskPlacement.test.ts`:
  - `not placed when no pomodoro is on the calendar`
  - `partial shows "2 of 3 on calendar"`
  - `placed and completed have no label`
  - `estimate missing counts as 1`
  - `focusBlockCountsByTaskId ignores breaks and recurring blocks`
  - `firstTaskWithRoom picks the first unplaced or partial task in list order`
- [ ] **Step 2: Run** `npx vitest run src/planner/taskPlacement.test.ts`. It is expected to FAIL.
- [ ] **Step 3: Implement** `taskPlacement.ts`, `AddTaskForm`, the row marker, the handle, the disabled "Make recurring" and the Back to list button. The three states must be easy to tell apart at a glance; the styling is up to you.
- [ ] **Step 4: Run** `npx vitest run && npm run lint && npm run build`. It is expected to PASS.
- [ ] **Step 5: Browser check.**
  - A task added from the list shows "Not on calendar".
  - A task added on an empty calendar slot lands there and shows no marker.
  - Back to list on a placed pomodoro brings back the marker.
  - "Make recurring" is disabled on an unplaced task.
- [ ] **Step 6: Commit** `feat(ui): add tasks from the list and show which are not on the calendar`.

### Task 7: Drag from the list onto the calendar with a live preview

**Files:**
- Create: `src/planner/dayCalendar/useListTaskDrag.ts`
- Modify: `src/planner/calendar.ts`, `src/planner/calendar.test.ts`, `src/planner/DayCalendar.tsx`, `src/planner/TimerColumn.tsx`, `src/App.tsx`, `src/index.css`

**Interfaces:**
- Consumes:
  - Task 1: `placePomodoros`, `busyRangesFromTimeline`.
  - Task 2: `dayStore.placeTask`.
  - Task 6: `taskPlacementStatus`, `focusBlockCountsByTaskId`, the `.task-drag-handle` element.
- Produces:
  - `pointerToStartMs(clientY: number, gridRect: { top: number; height: number }, bounds: CalendarBoundsRect, dateIso: string): number | null`: `null` when the pointer is above or below the grid. Otherwise the local time at that height, rounded with `roundToFiveMinutes`. It lives in `calendar.ts`.
  - **Grid ref lifted to App:** the ref is created in `App` and passed to `DayCalendar` as the prop `calendarGridRef`. `DayCalendar` stops creating its own.
  - `useListTaskDrag({ calendarGridRef, calendarBounds, timeline, dateIso, dayEndIso, onDrop }): { listDrag: ListDragState; beginListTaskDrag(event: React.PointerEvent, task: { taskId: string; title: string; remaining: number }): void }`.
    - **State:** `ListDragState = { taskId: string; title: string; remaining: number; preview: { placed: PlacedPomodoro[]; unplacedCount: number } | null } | null`.
    - **Pointer move:** recomputes `preview` with `placePomodoros(start = pointerToStartMs(...), count = remaining, busy = busyRangesFromTimeline(timeline), dayEndMs = dayEndIso)`. When the pointer is off the grid, `preview` is `null`.
    - **Pointer up:** with a preview, calls `onDrop(taskId, startIso)` with the preview's start. Without one, it cancels.
    - **Escape** cancels.
    - **Listeners:** window listeners, removed on up, cancel and unmount.
  - **`DayCalendar` props:**
    - `ghostPomodoros: { startIso: string; endIso: string; label: string }[]`: rendered as see-through blocks (class `calendar-block-ghost`), each showing `formatTime(start) - formatTime(focusEnd)`.
    - `ghostNote: string | null`: `` `${n} won't fit before ${formatTime(dayEndIso)}` `` when `unplacedCount > 0`.
  - **`onDrop` in App** calls `dayStore.placeTask(PLANNER_DATE_ISO, taskId, startIso, dayEndTime)`, then refreshes the tasks, the timeline and the timer.

- [ ] **Step 1: Write the failing tests** in `calendar.test.ts`:
  - `pointerToStartMs maps the grid height to local time, rounded to 5 minutes`: a 07:00–19:00 grid of height 1200, at y=605, gives 13:05.
  - `pointerToStartMs returns null above and below the grid`.
- [ ] **Step 2: Run** `npx vitest run src/planner/calendar.test.ts`. It is expected to FAIL.
- [ ] **Step 3: Implement** `pointerToStartMs`, `useListTaskDrag`, the ghost blocks and note, and the handle's `onPointerDown`.
- [ ] **Step 4: Run** `npx vitest run && npm run lint && npm run build`. It is expected to PASS.
- [ ] **Step 5: Browser check.**
  - **Spill rule:** drag a 3-pomodoro task over the half hour before a one-hour event. The ghosts show 1 before and 2 after, and the drop lands exactly there.
  - **Partly placed task:** dragging it places only the rest.
  - **Day end:** dragging near the day end shows "1 won't fit before …".
  - **Cancelling:** Escape, or releasing off the calendar, places nothing.
  - **Fully placed rows** have no handle.
  - No console errors.
- [ ] **Step 6: Commit** `feat(ui): drag tasks from the list onto the calendar with a live preview`.

### Task 8: Next open slot, click to place, and docs

**Files:**
- Modify: `src/App.tsx`, `src/planner/DayCalendar.tsx`, `src/index.css`, `docs/product-requirements.md`, `docs/architecture.md`, `PROJECT_OVERVIEW.md`

**Interfaces:**
- Consumes:
  - Task 1: `nextOpenSlot`, `busyRangesFromTimeline`.
  - Task 6: `firstTaskWithRoom`, `focusBlockCountsByTaskId`.
  - Task 2: `dayStore.placeTask`.
- Produces:
  - **App computes** `nextSlot = nextOpenSlot({ nowMs: nowTick, dayStartMs, dayEndMs, busy: busyRangesFromTimeline(timeline) })` and `nextTask = firstTaskWithRoom(tasks, counts)`. Both are memoised on the timeline, the tasks, the day boundaries and the existing 30-second `nowTick`.
  - **`DayCalendar` prop** `nextOpenSlot: { startIso: string; endIso: string; taskTitle: string; onPlace: () => void } | null`. It is `null` unless both `nextSlot` and `nextTask` exist.
  - **The band:** a soft band (class `calendar-next-slot`) over the gap, labelled `` `Next open slot · ${taskTitle}` ``. It is a button, so it is keyboard-reachable, and it stays visible during drags.
  - **Clicking the band** calls `dayStore.placeTask(PLANNER_DATE_ISO, nextTask.taskId, startIso, dayEndTime)`, then refreshes.

- [ ] **Step 1: Implement** the band and click-to-place. The rule is already unit-tested in Task 1.
- [ ] **Step 2: Update the docs.**
  - **`docs/product-requirements.md`:** tasks are placed by hand, plus the next open slot.
  - **`docs/architecture.md`:** `placement.ts`, `syncTimeline`, no re-plan.
  - **`PROJECT_OVERVIEW.md`:** replace "Pomodoro schedule generation" with manual placement.
- [ ] **Step 3: Run** `npx vitest run && npm run lint && npm run build`. It is expected to PASS.
- [ ] **Step 4: Browser check of the whole branch:**
  - The band sits in the first free 30 minutes after now and names the first unplaced task. Clicking it places that task with the spill rule.
  - With every task placed, there's no band.
  - Re-run the Task 5–7 checks.
  - Reload, and nothing moves.
  - No console errors.
- [ ] **Step 5: Commit** `feat(ui): highlight the next open slot and place the next task with a click`.
