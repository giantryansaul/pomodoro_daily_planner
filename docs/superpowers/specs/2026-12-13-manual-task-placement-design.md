# Manual task placement: design

Date: 2026-12-13

## Intent

The user wants to plan the day themselves. They write a list of what they want to do, estimate each item in pomodoros, and then drag the items onto the calendar where they want them. Today the planner places every task automatically. In the user's words, automatic placement "doesn't work in reality".

Three smaller calendar changes ride along:
- **Imported events stand out:** a slightly different colour, plus an extra icon.
- **5-minute positions:** blocks can be dropped on 5-minute marks instead of jumping to the half hour.
- **Live time:** a block's start time updates while it is being dragged.

## Goals

1. **Build the list:** tasks can be added from the task list ("Today's Tasks") with a title and a pomodoro estimate. A new task waits in the list, not on the calendar.
2. **Drag a task onto the calendar:** dragging a list row onto the calendar places all of the task's pomodoros back to back (25 minutes of focus and a 5-minute break each). The **spill rule** below says what happens when they run into something.
3. **Live preview:** while a task is being dragged over the calendar, the user sees where every pomodoro will land, using the same rule that saves them on drop.
4. **"Not on the calendar" marker:** the list shows which tasks aren't on the calendar yet, fully or partly.
5. **Next open slot:** the calendar highlights the next free gap where a task fits. Clicking it places the first task in the list that still has pomodoros off the calendar.
6. **Adding on the calendar still works:** a task or event added straight onto the calendar shows up in the list, and is placed where it was added.
7. **5-minute steps:** moving any block, and resizing an event, uses 5-minute steps, and the drop keeps that position.
8. **Live time while dragging:** a block being moved shows its preview start and end time as it moves.
9. **Imported events:** they get a slightly different colour from hand-added events, plus an extra icon that marks them as imported.

## Non-goals

- **Day arrows / other days:** deferred by the user ("stick to today only and disregard the arrows for now").
- **Saving tasks for future days:** deferred along with the arrows.
- **An automatic "fill my day" button:** the user rejected automatic placement. The next open slot highlight is the only help.
- **Reordering the list by drag:** not asked for. *My call:* out of scope.
- **Touch-specific gestures:** the pointer handling should work with touch where it naturally does, but there's no extra mobile work. Mobile is a v1 non-goal in the PRD.

## Anti-goals

- **A task moving without the user moving it.** No action other than the user's own drag, click-to-place, "Back to list" or delete may change where a task's pomodoros sit. This includes adding or removing events, importing, editing estimates, completing items and reloading the page.
- **The preview lying:** what lands on drop must be exactly what the preview showed.

## Constraints

- Browser-only React 19 + TypeScript + Vite app. All durable writes go through `src/dayStore.ts`, the only module that touches `localStorage`.
- The calendar is the day's timeline: `ScheduleBlock`s of type `focus`, `break`, `fixed_event` and `recurring_event`, stored in the day bundle `pomDay.day.<YYYY-MM-DD>`.
- A pomodoro is 25 minutes of focus followed by a 5-minute break (`FOCUS_SESSION_MINUTES = 30` in `src/planner.ts`).
- Three colour themes (Light, Dark, Paper) set their colours as CSS variables in `src/index.css`. New colours need a value in each theme.
- Days already saved in users' browsers must keep working with no migration step.

## How it works today (what changes)

- **No way to add from the list:** the only way to add a task is the "Add task" button on an empty half-hour slot of the calendar.
- **The planner rebuilds the calendar after almost every action.** `generateAndPersist` in `src/dayStore.ts` has 17 call sites. It throws away planned blocks and rebuilds them with `generatePlan` (`src/planner.ts`). Tasks are put back near their old positions, and any task that clashes slides to the next free time. Tasks that don't fit trigger the "N tasks could not be fully scheduled" warning.
- **The half-hour jump:** dragging a block already previews in 5-minute steps (`useCalendarMoveDrag`). On drop, `commitCalendarMove` in `src/hooks/useTimelineActions.ts` runs the start through `snapMinutesToNearestSlot` (`src/planner/calendar.ts`), which rounds it to the nearest half hour.
- **Imported events look like hand-added ones:** they have a dashed left border (`.calendar-block-imported`) and the same `CalendarDays` icon as every other event.

## Approaches

The way to build placement was the user's choice.

- **A. One placement rule shared by the preview and the drop (picked).** A pure function takes a start time, a pomodoro count and what's already on the calendar, and returns each pomodoro's position, plus how many didn't fit. The drag preview calls it on every pointer move and the drop saves its result. Tasks' focus and break blocks stay in the timeline as they are now, so a task with no blocks on the calendar counts as "not placed", and existing days keep working. The drag uses pointer events, like the existing calendar moves. The browser's built-in drag-and-drop gives too little control over a live preview.
- **B. Store one start time per task and rebuild its blocks from it (rejected).** It is simpler to save, but it breaks as soon as the user moves a single pomodoro somewhere else, because one start time no longer describes the task.

The user picked A. Because the preview and the drop share the rule, the preview cannot disagree with the result.

## Decided behaviour

### The placement rule (the spill rule)

The user's words: "the first ones land, but the remaining tasks go after the event." Their example: a 3-pomodoro task, with a one-hour event starting in half an hour, is dropped on the empty half hour. The first pomodoro fills that half hour, and the other two go right after the event.

Precisely:
- **Start:** the drop position, rounded to 5 minutes.
- **Each pomodoro, in order:** it needs 30 free minutes. While its 30 minutes would overlap anything already on the calendar, the cursor jumps to the end of the thing it overlaps. The pomodoro is placed there, and the next one starts where it ends.
- **"Anything on the calendar"** means every block on today's timeline: fixed events (imported or not), recurring calendar events, recurring task sessions, other tasks' pomodoros, and completed blocks. *My call:* everything counts, so a drop never lands on top of anything.
- **Dropping inside an event** follows from the same rule: the first pomodoro goes right after the event.
- **Day end:** a pomodoro that would end after the day end (Options › day end) isn't placed. It and any later ones stay in the list as not on the calendar. *My call:* the preview says so, for example "1 won't fit before 10:00 PM".
- **The past:** a drop earlier than now is allowed, with no special case. *My call:* it lets the user log what they already did.

### Dragging from the list

- **Draggable rows:** a list row can be dragged while it has pomodoros not on the calendar. It shows a grip handle while it can be dragged.
- **Dropping a partly placed task** places only its remaining pomodoros, using the same rule.
- **Preview:** while the pointer is over the calendar, see-through ("ghost") blocks show each pomodoro at its resolved position with its times, plus the "won't fit" note when it applies.
- **Cancelling:** moving the pointer off the calendar hides the preview. Releasing there, or pressing Escape, cancels the drag.

### The "not on the calendar" marker

There are three list states for a task that isn't completed:
- **Not on the calendar:** a hollow marker, the text "Not on calendar", and the drag handle.
- **Partly placed:** for example "2 of 3 on calendar", with the drag handle.
- **Fully placed:** no marker and no handle.

*My call:* the exact styling is the builder's, as long as the three states are easy to tell apart at a glance. A completed task shows no marker, whatever its placement.

### Adding a task from the list

- **The form:** at the top of "Today's Tasks" there is a title field, a pomodoro estimate (1 to 5, the existing `MIN_POMODORO`/`MAX_POMODORO`) and an add button. Enter also adds.
- **New tasks** go to the bottom of the list, not on the calendar.
- *My call:* the estimate defaults to 1 and resets after each add.

### Adding a task on the calendar

The existing "Add task" slot popover keeps its half-hour slots. It now places the task's pomodoros at the slot's start with the spill rule, and the task appears in the list. The slot popover itself is unchanged; the user didn't ask for 5-minute slots there.

### Next open slot

- **Where:** the earliest gap of at least 30 free minutes that starts at or after now (rounded up to 5 minutes) or the day start, whichever is later, and ends by the day end.
- **When:** it's highlighted only while some task in the list still has pomodoros off the calendar.
- **What it shows:** a soft band over the gap with a label naming the task it would place, for example "Next open slot · Write report".
- **Click to place:** clicking the band places the first task in the list order that has pomodoros off the calendar. They start at the gap's start, using the spill rule.
- *My call:* the band stays visible during drags. It updates as now moves forward, on the existing 30-second tick.

### Moving blocks that are already on the calendar

- **One pomodoro at a time:** dragging a single pomodoro moves just that pomodoro and its break, exactly to the drop position in 5-minute steps. There's no spill and nothing else moves. If it lands on something, the existing clash highlight shows it.
- **Events** move and resize in 5-minute steps, and imported events stay locked. *My call:* the 30-minute minimum event length (`MIN_EVENT_DURATION_MIN`) stays.
- **Live time:** the block being dragged shows its preview start and end times instead of its saved ones. For a resize, it shows the preview end time.

### Clashes

Clashes are shown, not fixed. Overlaps keep the existing clash highlight and warning (`ConflictBanner`), but the warning's "Regenerate" button goes away, because nothing re-plans any more. The "N tasks could not be fully scheduled" warning goes away too; the list marker replaces it.

### Changing estimates and completion

These are *my calls* that follow from the anti-goal:
- **+1 pomodoro** adds one pomodoro that isn't on the calendar. Nothing is added to the calendar automatically.
- **−1 pomodoro** takes away an unplaced pomodoro first. If every pomodoro is placed, it removes the latest planned (not completed) pomodoro and its break from the calendar. It never goes below 1 or removes completed work.
- **Finishing one pomodoro** on the calendar marks only that pomodoro completed. Today it marks the whole task completed (`markBlockCompleted`), which would hide the marker and the drag handle on a partly placed task. The task becomes completed once all of its estimated pomodoros are completed. Undoing a pomodoro makes the task pending again.
- **Ticking the task in the list** works as today: all its planned blocks become completed. Unplaced pomodoros of a completed task are no longer marked.

### Back to list

A placed task's pomodoro on the calendar gets a "Back to list" action. It takes every planned (not completed) pomodoro of that task off the calendar, and the task stays in the list. This is separate from delete, which keeps removing the task entirely. If the timer is on one of those pomodoros, the timer resets, the same as when a block is deleted today.

### Recurring items

- **Recurring tasks** always have a set time (templates require one). They appear on the calendar at that time by themselves, as now, because the user chose the time when setting them up.
- **When they're laid out:** a recurring task is laid out when the day has the recurring item but none of its blocks are on the timeline. That happens when the day is first opened, when the item is created, and when its time is edited, using today's rule of sliding past events. After that its blocks are stored, and nothing re-lays them out because something was added later. "Has any blocks on the timeline, completed or planned" is the laid-out test, so saved days need no flag and no migration.
- **In the list,** recurring rows stay calendar-only. They get no "not on calendar" marker, no drag handle and no "Back to list". *My call:* a recurring row's pomodoros are always on the calendar, so the marker has nothing to say.
- **Dragging a recurring pomodoro** moves it for today only, as now. The template's time doesn't change.
- **A recurring row's +1** adds one pomodoro straight after its last one, using the spill rule. It goes on the calendar because recurring items are calendar-only; nothing else moves. **Its −1** removes its latest planned pomodoro. Whether the change applies to today only or to the template follows the existing recurring edit choice. *My call.*
- **"Make recurring" on a task** needs a start time, and takes it from the task's first pomodoro, as now. It's disabled, with the tooltip "Put it on the calendar first", while the task has no pomodoro on the calendar. *My call:* there are no time-less recurring tasks.
- **Recurring calendar events** (such as Lunch) behave like fixed events.

### Events, imports and the Options menu

- **Events:** adding, editing, moving or deleting an event changes only that event's block. Tasks never move because of it.
- **Importing** adds and removes imported events only. It no longer rebuilds the plan; any clashes it causes are shown.
- **Reset day** sends every task back to the list (no pomodoros on the calendar) and clears completion and the timer, as it does now. Events stay. Recurring tasks are laid out again at their set time, undoing any moves made today. *My call:* reset means starting the day over.
- **Clear day** is unchanged: it removes tasks and hand-added events, and keeps imported events.

### Imported events

- **Colour:** imported events use their own background and border, slightly different from hand-added events and still recognisably an event. It's defined as new CSS variables in all three themes.
- **Icon:** they show an extra icon, lucide's `CalendarArrowDown` (it's in the installed `lucide-react`), next to the existing `CalendarDays` icon. The existing tooltip "Imported from your calendar file" stays.
- *My call:* the dashed left border is replaced by the new colour.

### Existing saved days

Saved days need no migration. Task pomodoros already on a day's timeline stay where they are as placements. A task with no blocks shows as not on the calendar.

## Store and planner changes

- **Calendar changes come only from explicit actions.** Focus and break blocks are created, moved or removed only by the user actions above, and are never rebuilt wholesale.
- **The planner's job shrinks** to the placement rule, plus laying out recurring task sessions with a set time. Automatic placement of tasks (`expandSessions`, the free-window filling and the `unscheduledTasks` overflow) goes.
- **Every action that calls `generateAndPersist` today** needs a direct edit to the timeline instead, without moving task pomodoros.
- **Docs:** update `docs/planner-engine.md`, `GLOSSARY.md`, `docs/product-requirements.md` and `docs/architecture.md`. The glossary's opening line, "the planner fills the rest of the day", stops being true. *My call:* add glossary terms for placing a task and for the next open slot.

## Testing

- **The placement rule** is a pure function with unit tests. Cover at least: the user's example (3 pomodoros, a one-hour event in half an hour, so 1 lands before and 2 after), dropping inside an event, a gap shorter than 30 minutes being skipped, running out at the day end, and placing only the remaining pomodoros of a partly placed task.
- **Store tests** check that adding, editing or deleting an event, importing and changing an estimate never move a placed pomodoro, and that "Back to list", Reset day and click-to-place behave as described.
- **Browser check:** drag from the list with the live preview, the spill rule around a meeting, 5-minute drops, live times while dragging, the next open slot and clicking it, imported event colour and icon in all three themes, and no console errors.

## Left to the builder

- **Code structure:** component and hook structure, and the module the placement rule lives in.
- **Store refactor:** how `generateAndPersist` and `generatePlan` are taken apart.
- **Visual details:** colours, ghost block styling and marker styling, within the constraints above.
- **Drag mechanics:** pointer capture details, auto-scroll near the calendar edges, and the drag image for the list row.
