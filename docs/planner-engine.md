# Planner Engine Specification (v2)

## Objective

The user places tasks on the calendar by hand. The planner has two jobs:

- **The placement rule:** turn a start time, a pomodoro count and the calendar's busy time into pomodoro positions. Dropping or adding a task uses it.
- **Keeping the timeline in step with the day (`syncTimeline`):** events and recurring items get their blocks. A task's pomodoros are never moved by it.

Nothing re-plans the day. A task's pomodoros change only when the user places a task, moves a pomodoro, sends a task back to the list, lowers its estimate with −1 (which takes an unplaced pomodoro first, then the latest planned one and its break), or deletes it.

## The placement rule

The rule lives in `src/planner/placement.ts` (`placePomodoros`). It's a pure function with no storage access.

- **Pomodoro:** 25 minutes of focus plus a 5-minute break, 30 minutes in all (`FOCUS_SESSION_MINUTES`). A pomodoro needs 30 free minutes.
- **Start:** the requested start, rounded to 5 minutes.
- **Each pomodoro, in order:** while its 30 minutes would overlap anything busy, the cursor jumps to the end of what it overlaps. The pomodoro is placed there, and the next one starts where it ends. This is the spill rule: with a one-hour event in half an hour, a 3-pomodoro task puts 1 pomodoro before the event and 2 after it.
- **Busy time** is every block on the timeline (`busyRangesFromTimeline`): fixed events, recurring events, recurring task sessions, other tasks' pomodoros, and completed blocks.
- **Day end:** a pomodoro that would end after the day end isn't placed. It and any later ones are returned as `unplacedCount` and stay in the list.
- **Output:** each placed pomodoro becomes one `focus` block and one `break` block (`focusAndBreakBlocks`). Both carry the same `sourceTaskId` and `sourceDailyRecurringId`. The break is labelled "Break".

`nextOpenSlot` uses the same busy time to find the earliest gap of at least 30 free minutes from now (or the day start) that ends by the day end.

## Store operations (`src/dayStore.ts`)

- **`addTask`:** adds a task to the bottom of the list, off the calendar.
- **`placeTask(dateIso, taskId, startTimeIso, dayEndTimeHhmm)`:** places the task's pomodoros that aren't on the calendar yet (`max(1, estimate)` minus its focus blocks of any status), from `startTimeIso`, with the spill rule. The day end is `dayEndTimeHhmm` on that day. A completed task is refused.
- **`unplaceTask`:** takes the task's planned pomodoros (focus blocks and their breaks) off the calendar. Completed pomodoros stay. The task stays in the list.
- **`appendTaskWithPreferredStart`:** `addTask`, then `placeTask` at the chosen calendar slot.
- **`appendFixedEvent`, `removeFixedEventById`, imports:** change only event blocks. A task under a new event stays where it is, and the clash is shown.
- **`resetDay`:** clears the timeline, completion and the timer, then runs `syncTimeline`. Every task goes back to the list, and recurring tasks are laid out at their set time again.
- **`clearDay`:** removes tasks and hand-added events, keeps imported events, re-creates recurring items, then runs `syncTimeline`.
- **Day start and end** are saved defaults only. Changing them moves nothing.

## `syncTimeline`

Store methods that add, remove or change tasks, events or recurring items run it before saving, and the app runs it (`syncDay`) when the day loads. It's how saved days are fixed up; there's no migration step. In order:

1. **Adopt legacy breaks:** a `break` with no source ids that starts at a focus block's end takes that focus block's `sourceTaskId` and `sourceDailyRecurringId`. Days saved before breaks carried a source are fixed this way, so deleting a task takes its breaks with it.
2. **Drop orphans:** remove planned focus and break blocks whose task or daily recurring item no longer exists, and planned breaks that have no focus block of the same source ending at their start. Completed blocks always stay: completed work leaves the calendar only through an explicit delete (`removeTaskById`, `deleteRecurringTemplate`, which strips the item's blocks itself) or a reset.
3. **Fixed events:** each fixed event has exactly one `fixed_event` block. An existing block takes the event's title and times and keeps its status. A missing one is created. Blocks whose event is gone are removed.
4. **Recurring calendar events:** each timed `calendar_event` daily item has one `recurring_event` block. An existing block is kept as it is. A missing one is created, unless the item is already completed. Blocks whose item is gone are removed.
5. **Recurring tasks:** a daily item of kind `task` with a start time, not completed, and with **no** blocks on the timeline is laid out with the placement rule: start at the item's time, count is the item's estimate, busy time is the whole timeline, and there's no day end. Items are laid out in start-time order, so they slide past events and each other. "Has any blocks, completed or planned" is the laid-out test, so a laid-out item is never laid out again because something was added later. A laid-out item keeps its place, but its pomodoro count follows its estimate: missing pomodoros are added straight after its last block with the placement rule (no day end), and when it has too many, its latest planned pomodoros and their breaks are removed. Completed ones are never removed.
6. **Task pomodoros:** never moved.
7. **The timer:** if a block it removed was the timer's `activeBlockId`, the timer resets.

## Timer coupling

- The timer reads its active block id from the day bundle's `timerSession`, and the ordered blocks from the same bundle's `timeline`.
- Removing a block the timer is on (unplacing, deleting a task or event, or a removal by `syncTimeline`) resets the timer instead of leaving a dead `activeBlockId`.
- Completing or reverting a break never changes a task's status. Only focus blocks count.

## Clashes

Clashes are shown, and nothing moves until the user picks a fix. Every overlapping block gets a red outline, and a message above the calendar lists each overlapping task once (`src/planner/overlaps.ts`) with its fixes:

- **Move to a time:** puts the task's overlapping planned pomodoros in the first free time after the overlap that is not already past, with the spill rule. Once nothing fits before the day end, it offers the first free time after the overlap, even if that has passed. Pomodoros that do not overlap, and completed ones, stay put. Not offered when there is no room.
- **Remove from calendar:** the same as **Back to list**, for one-off tasks only. A recurring task would be laid out again at the next sync.

Events are never moved by a fix: the user moves those.
