# Architecture (v1, frontend-only)

## System overview

Pom Day is a single static React app:

- **Frontend**: React 19 + TypeScript + Vite.
- **Storage**: the browser's `window.localStorage`.
- **Backend**: none. There is no server, no API, and no network call.

The app is built with `vite build` into a static `dist/` bundle and can be served by any static host or opened from disk.

## Module boundaries

```
src/
  main.tsx              # React bootstrap
  App.tsx               # Page: task list, calendar, timer; calls dayStore for every read/write
  dayStore.ts           # The only module that touches localStorage; owns syncTimeline
  planner/placement.ts  # Pure placement rule: placePomodoros, nextOpenSlot, busyRangesFromTimeline
  planner/taskPlacement.ts  # Per-task placement status and the first task with room
  planner/nextSlotBand.ts   # Props for the next-open-slot band
  notifications.ts      # The only module that touches the browser's Notification API
  hooks/useTimeUp.ts    # Reports once when the running session's time runs out
  hooks/useBlockCompletion.ts  # Completes a block, by hand or when its time runs out, and starts the next one
  storage/local.ts      # Typed JSON wrapper over window.localStorage
  types.ts              # Shared domain types
```

- `App.tsx` never reads or writes `localStorage` directly. It calls `dayStore.*` (async functions returning resolved Promises so call sites can `await` naturally).
- `dayStore.ts` orchestrates day bundle reads, applies validation, runs `syncTimeline` before saving, and writes results back to storage.
- `placement.ts` has zero I/O. It can be unit-tested without DOM or storage stubs.
- Nothing re-plans a day. `placeTask` and the drag/slot flows call `placePomodoros`; `syncTimeline` gives events and recurring items their blocks and never moves a task's pomodoros. See `docs/planner-engine.md`.

## Time and date contract (canonical)

To keep validation and scheduling deterministic:

- **Day identity**: `YYYY-MM-DD` in the user's local timezone. Computed once at app load: `new Date().toISOString().slice(0, 10)`.
- **Day-bundle storage key**: `pomDay.day.<YYYY-MM-DD>`.
- **Stored timestamps** are ISO-8601 strings for persisted block/event instants.
- **Validation comparisons** for "same day" and planning windows use the local-timezone day key.
- **Planner ordering** uses normalized epoch timestamps derived from those ISO strings.

DST behavior is inherited from the platform `Date`: non-existent local times produce invalid `Date` instances which validators reject; ambiguous local times use the platform's default offset.

## Storage layout

All keys are namespaced under `pomDay.*` in `window.localStorage`.

| Key | Shape | Purpose |
|---|---|---|
| `pomDay.schemaVersion` | `"1"` | Bump on breaking changes; future migrations branch on this. |
| `pomDay.dayBoundaryDefaults` | `{ dayStartTimeHhmm, dayEndTimeHhmm }` | Default planning window. Seeded with `07:00`/`19:00` on first read. |
| `pomDay.recurringTemplates` | `RecurringTemplate[]` | Global recurring list. Seeded once with 4 defaults: Inbox zero, Read technical post, Exercise, Lunch. |
| `pomDay.day.<YYYY-MM-DD>` | `DayBundle` | Per-day aggregate (see below). |
| `pomDay.calendarImport` | `CalendarImportRecord` | Calendar file import prefs, status and pending days (see below). Absent until the first import or prefs save; reads fall back to defaults. |

### DayBundle

```ts
type DayBundle = {
  id: string;                      // stable per-day uuid
  dateIso: string;                 // matches the storage key suffix
  tasks: Task[];                   // user-defined work for the day
  fixedEvents: FixedEvent[];       // calendar constraints, added by hand or imported
  dailyRecurring: DailyRecurringItem[]; // materialized from templates on first touch
  timeline: ScheduleBlock[];       // event, recurring and task blocks + completion status
  timerSession: TimerSession;      // execution timer state for the day
  dismissedImportIds?: string[];   // externalIds of imported events deleted from this day; absent = []
  createdAt: string;
  updatedAt: string;
};
```

The bundle is the unit of write — every `dayStore` mutation rewrites the whole bundle for its date. Bundle size is small (typical: a few KB) and well within `localStorage`'s ~5MB budget.

`FixedEvent` has three optional fields for imported events:

```ts
source?: "import";     // absent = added by hand
calendarKey?: string;  // which calendar in the export it came from; drives per-calendar replacement
externalId?: string;   // `${UID}|${original occurrence start as UTC ISO}`; matches the event across re-imports
```

Imported events cannot be moved, renamed or made recurring (`updateTimelineEvent` and `promoteFixedEventToRecurringTemplate` return `{ ok: false }`). Deleting one appends its `externalId` to the day's `dismissedImportIds`, so a re-import does not bring it back. `clearDay` keeps them.

### CalendarImportRecord

```ts
type CalendarImportRecord = {
  calendarPicks: Record<string, boolean>; // calendar key -> ticked in the import dialog
  includeFree: boolean;                   // "Include events marked free"; defaults to true
  ownerEmail: string | null;              // used to detect declined events when the file doesn't name the owner
  lastImportedAt: string | null;          // ISO; drives the Options menu status line
  pending: Record<string, ImportInput[]>; // future dateIso -> imported pieces
};
```

An import writes today's events straight into today's bundle. The next 6 days are parked in `pending` instead, because creating their bundles early would materialize their recurring items too soon. `applyPendingImport` merges a day's entry into its bundle when that day is opened, then deletes the entry. Dates before the current local date are pruned from `pending` on every read and write, and each import also drops the entries for its own "today" and earlier.

### Migration note

Everything the calendar import adds is optional: the `pomDay.calendarImport` key, the `FixedEvent` fields and `dismissedImportIds`. Existing data needs no changes, and `schemaVersion` stays `1`.

## Domain model

- **DayBundle**: per-date aggregate root for all day-bound records.
- **Task**: user-defined daily work item.
- **RecurringTemplate**: reusable global checklist template (lives outside any day bundle).
- **DailyRecurringItem**: day-specific recurring instance materialized from a template.
- **FixedEvent**: immutable day constraint (for example a meeting), not a task.
- **ScheduleBlock**: focus, break, fixed_event, or recurring_event entry on the day timeline; carries a `status` (`planned`/`completed`/`skipped`).
- **TimerSession**: live execution cursor for the day. While running, elapsed time is `elapsedSeconds` (run before the last start) plus the time since `startedAt`; pausing folds that into `elapsedSeconds`. It follows the clock, so it keeps counting while the tab is closed or in the background.

## dayStore surface

`dayStore` mirrors the old REST contract one-for-one so call sites in `App.tsx` keep their shape. Each function is `async` and returns a resolved Promise.

| Function | Purpose |
|---|---|
| `getDayBoundaryDefaults` / `setDayBoundaryDefaults` | Read or persist the default planning window. |
| `getTasks` / `replaceTasks` | Bulk replace the day's task list. |
| `getRecurring` / `updateRecurring` | Read materialized recurring items; apply per-day completion or timed/template edits. |
| `createRecurringTemplateForDay` | Append to global templates and re-materialize the day. |
| `getEvents` / `replaceEvents` | Bulk replace fixed events with HH:MM and overlap dedupe. `replaceEvents` drops import fields, so it is not for imported events. |
| `addTask` | Add a task to the bottom of the list, off the calendar. |
| `placeTask` | Place the task's pomodoros that are not on the calendar yet, from a start time, with the spill rule. Refuses a completed task. |
| `unplaceTask` | Send a task back to the list: take its planned pomodoros off the calendar. |
| `appendTaskWithPreferredStart` | `addTask`, then `placeTask` at the chosen calendar slot. |
| `resetDay` | Clear the timeline, completion and timer; every task goes back to the list; recurring tasks are laid out again. |
| `clearDay` | Wipe tasks, manual events, recurring, timeline, and timer; reseed recurring from active templates. Imported events are kept. |
| `getTimeline` | Return the day's `timeline` slice. |
| `markBlockCompleted` | Mark a timeline block (and any source task) completed. |
| `updateFocusSession` / `updateTimelineEvent` | Inline-edit a focus block + adjacent break, or a fixed event. |
| `moveFocusSessions` | Move several focus blocks at once, each with its own break; all or nothing. Used by the overlap fixes. |
| `getTimerSession` / `upsertTimerSession` | Read or upsert the per-day execution timer. |
| `getCalendarImportRecord` / `saveCalendarImportPrefs` | Read the import record (defaults when absent) or save the dialog's picks, `includeFree` and owner email. |
| `importCalendarEvents` | Merge today's imported pieces into today; park the next 6 days in `pending`; set `lastImportedAt`. |
| `applyPendingImport` | Merge a day's pending pieces into its bundle once, on open. |
| `removeImportedEvents` | Remove today's imported events and dismissals, empty `pending`, clear `lastImportedAt`. |

Validation rules carried over from the previous backend:

- HH:MM strings match `^([01]\d|2[0-3]):[0-5]\d$`.
- `start < end` for any time range.
- Fixed events deduped by `title|startTimeIso|endTimeIso`.
- Recurring template input requires non-empty title plus a valid start/end pair.

## Day state model

The page has no editing and timeline modes. Tasks, events, recurring items and the calendar are all on screen, and each change is saved as it is made.

- A task starts on the list. `placeTask` puts its pomodoros on the calendar; `unplaceTask` takes the planned ones back off.
- A task's placement is read from the timeline: its focus blocks of any status, against its estimate (`taskPlacementStatus`).
- The next open slot is derived on screen from the timeline, the day bounds and a 30-second clock tick. It is not stored. Clicking it calls `placeTask` for the first task that still has pomodoros off the calendar.
- `syncTimeline` runs before every save and when a day loads, so saved days need no migration step. It never moves a task's pomodoros.

## Modeling decisions to avoid foot-guns

- Recurring templates are global; only daily recurring item instances are day-bound.
- Fixed events are distinct constraints, not synthetic task rows.
- Task pomodoros, completed history and event blocks live in the same `timeline` array; only the user's own actions change where a task's pomodoros sit.
- Timeline rendering composes fixed events, recurring events, and focus/break blocks; sort key is `startTimeIso`.

## Integration-ready design points

- A future calendar/Obsidian adapter slots in as a new module that reads and produces the existing types — `dayStore` then accepts adapter outputs through new functions rather than coupling them to `App.tsx`.
- Provider payloads are never persisted directly; map to internal model first.

## Definition of done evidence

For architecture-affecting changes, change notes must include:

- updated storage shape documentation if `dayStore` keys or bundle fields change
- migration impact statement (how is existing localStorage handled? bump `schemaVersion`?)
- explicit out-of-scope confirmation for v1 non-goals
