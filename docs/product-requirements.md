# Product Requirements (v1)

## Product goal

Help a single user start each day with a concrete, time-boxed execution plan by combining prioritization, constraints, and Pomodoro scheduling in one guided flow.

## Primary user outcome

By the end of the morning planning session, the user has:

- A list of the day's tasks, each with a pomodoro estimate.
- Their known events on the calendar (typed in or imported).
- Each task's pomodoros placed on the calendar, by hand.
- A currently active timer with clear next action.

## Required user flow

The day is one page: a task list, the calendar and the timer. The user plans and runs the day without leaving it.

1. **List tasks.** The user adds tasks with a pomodoro estimate (1 to 5). A new task goes on the list and not on the calendar.
2. **Place tasks.** Nothing places tasks automatically. The user does it by:
   - dragging a task from the list onto the calendar, with a live preview of where its pomodoros will land;
   - adding a task from an empty calendar slot, which places it there;
   - clicking the **next open slot** band, which places the first task that still has pomodoros off the calendar.
   A task on the calendar can be moved, resized (events) or sent **Back to list**. The list shows `Not on calendar` or `n of m on calendar` for each task.
3. **Run the day.** Start the timer on a block, complete blocks, and the timer follows the calendar.

Recurring tasks with a set time are the only tasks that go on the calendar by themselves.

## Functional requirements

### Daily tasks

- User can create, edit, delete and reorder daily tasks.
- Every visible task row has an Edit control for in-place title and estimated Pomodoro changes.
- Task fields: title, estimated pomodoros (optional), notes (optional), priority rank.
- Tasks are tied to a specific day.

### Recurring checklist

- User can manage recurring templates (for example: inbox zero, reading, exercise, lunch).
- Templates appear automatically on each new day.
- User can check/uncheck or strike through recurring items for that day only.

### Fixed events

- User can add, edit, and remove fixed events for the selected day.
- Events are treated as non-negotiable schedule constraints.
- Duplicate or invalid event entries are ignored/rejected before it reaches the calendar.
- User can import events from an `.ics` calendar file (Google Calendar export: a `.zip` with one `.ics` per calendar, or a single `.ics`) via **Import calendar…** in the Options menu. The file is read in the browser only; today plus the next 6 days are imported, and re-importing replaces each imported calendar's events without touching manual ones.

### Placing tasks

- A pomodoro is 25 minutes of focus plus a 5-minute break, 30 minutes in all, and needs 30 free minutes.
- Drops, moves, resizes and the start of the next open slot sit on 5-minute marks.
- Placing a task puts only the pomodoros that are not on the calendar yet. Pomodoros that would overlap something on the calendar land after it (see `docs/planner-engine.md`).
- Pomodoros that would end after the day end are not placed; the task keeps them in the list and the preview says how many won't fit.
- The **next open slot** is the earliest gap of at least 30 free minutes from now (or the day start) to the day end. It is highlighted on the calendar with the title of the first task that still needs placing. With every task placed, there is no highlight.
- From the keyboard, Enter or Space on a task's drag handle places the task at the next open slot; with no open slot it does nothing.
- An empty slot at or after the day end (the calendar can run past it for a late event) offers only **Add event**.
- No action other than the user's own drag, click-to-place, **Back to list**, overlap fix or delete changes where a task's pomodoros sit. Adding an event never moves a task; a clash is shown with suggested fixes (move the task to free time, or take it off the calendar), and nothing moves until the user picks one.
- Timeline display order is chronological by timestamp, not insertion order.

### Timer execution

- Timer can start, pause, resume, skip to next block, and mark block complete.
- Active timer state survives refresh/restart through `localStorage` persistence.
- When a pomodoro's time runs out, it is marked completed and its break starts straight away. When a break's time runs out, the next unfinished pomodoro starts. Events are skipped, and after the last block the timer ends.
- If the time ran out while the app was closed or the computer slept, the timer moves on by one block only, and that block starts from the moment the user is back.
- When a pomodoro's or a break's time runs out, the browser shows one notification naming it. The app has to be open in a tab, which can be in the background.
- The app asks for permission to notify when the user starts the timer, never on opening. It has no setting of its own for this: the user turns notifications off in the browser.

## Non-functional requirements

- Frontend-only operation. No required network access; the static bundle works offline once loaded.
- Durable per-browser persistence in `window.localStorage`. Data does not sync across browsers or devices.
- Deterministic placement for identical inputs.
- Fast startup suitable for daily morning use.
- Accessible UI controls and clear text contrast.

## Non-goals (v1)

- Calendar API sync (live connection to Google Calendar or other providers). Importing an exported `.ics` file is in scope.
- Obsidian note ingestion.
- Evaluate with an AI agent to make a better plan or create new tasks.
- Shared workspaces or multi-user accounts.
- Cloud backup and remote sync.
- Mobile app support.
- Different times for pomodoros.
- Other user settings.

## Acceptance criteria (v1)

- A first-time user can list tasks, place them on the calendar and run the day without docs.
- Data remains available after app restart. State is persisted.
- Pomodoros that won't fit before the day end are visible and understandable.
- Active timer accurately reflects current block and elapsed/remaining time.
- Reloading the page moves nothing and does not duplicate events.
- Events and blocks display in chronological order, including early events before later events.

