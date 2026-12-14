# Calendar File Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user pick a Google Calendar export (`.zip` or `.ics`) and get the next 7 days of meetings as **imported events** that the planner schedules pomodoros around.

**Architecture:**
- **Pure modules** under `src/calendarImport/` handle the file work:
  - read the file and split it into calendars;
  - expand and filter events into day-clipped `ImportInput` values;
  - merge those into a day's fixed events.
- **`dayStore`** (still the only module that touches `localStorage`) stores today's imported events in today's bundle. It parks the next 6 days in a "pending" record that is applied when each day is first opened. Creating future day bundles early would freeze their recurring items too soon, so they are not created at import time.
- **A hook and a dialog** wire the flow into the Options menu.

**Tech Stack:** React 19, TypeScript 5.8, Vite 5, Vitest 3 (node environment, `src/**/*.test.ts` only), `ical.js` v2 (MPL-2.0), `fflate` (MIT).

**Spec:** [docs/superpowers/specs/2026-11-29-ics-calendar-import-design.md](../specs/2026-11-29-ics-calendar-import-design.md). Read it alongside this plan. Format background: [docs/research/google-calendar-import.md](../../research/google-calendar-import.md) §7–7a.

## Global Constraints

- No network calls anywhere in this feature. All parsing happens in the browser.
- Provider payloads are never persisted raw. Only `ImportInput` / `FixedEvent` fields are stored.
- Only `src/dayStore.ts` (through `src/storage/local.ts`) reads or writes `localStorage`. New keys are namespaced `pomDay.*`.
- Imported event times are stored as UTC `Date.prototype.toISOString()` strings. That is the same form UI-created events already use, through `isoAtDateHhmm` in `src/planner/time.ts`. The rest of the codebase's formats are left as they are.
- Window: **today plus the next 6 days** (7 local dates), computed from the **local** date.
- Skipped: all-day (`VALUE=DATE`), declined (owner `PARTSTAT=DECLINED`), `STATUS:CANCELLED`. Free (`TRANSP:TRANSPARENT`) events are imported only when **"Include events marked free"** is on. It defaults **on** and is remembered.
- An empty or missing title becomes **"Busy"**. Events crossing midnight are clipped to each local day they cover.
- Copy:
  - **Menu item:** "Import calendar…"
  - **Checkbox:** "Include events marked free"
  - **Status line:** `Imported <Mon D>, <h:mm AM> · <n> events today`
  - **Remove link:** "Remove imported events"
- Test fixtures are synthetic. **Never** use, copy or commit the user's real export.
- Before `npm` commands in a fresh shell, run `. ~/.nvm/nvm.sh && nvm use`.

## Review Focus

1. **An evening import west of UTC lands on the right local day.** Today's UTC-derived `PLANNER_DATE_ISO` would put it on tomorrow. `main` already fixed `PLANNER_DATE_ISO`; the import side is pinned by Task 3 tests run under `TZ=America/Los_Angeles`.
2. **The DST day (2026-11-01 in Los Angeles) is 25 hours long.** Day clipping must use local midnights, not `+24h`. Pinned in Task 3.
3. **A deleted imported event stays gone on re-upload, and "Remove imported events" brings it back next time.** Pinned in Task 5.
4. **Exceptions belong to their own series.** A moved recurring instance must land on its new day, and an exception VEVENT from a *different* UID must not attach to this series (the known `ical.js` pitfall). Pinned in Task 3.
5. **Bad files fail cleanly.** A non-calendar file or a zip with no `.ics` shows a readable error and changes no state. A file with nothing in the window still imports: it clears earlier imported events from the file's calendars, ticked or not (so a calendar emptied in Google clears here too) and shows an informational, not error, message. Pinned in Tasks 2 and 3; the message copy is in Task 6.

---

### Task 1: Day arithmetic, imported-event fields, and local event times

`main` already has `localDateIso` in `src/planner/constants.ts` (with tests in `src/planner/constants.test.ts`) and sets `PLANNER_DATE_ISO = localDateIso(new Date())`. That part of the "today" fix is done. This task adds the rest.

**Files:**
- Modify: `src/planner/constants.ts` (add `addDaysIso` next to `localDateIso`)
- Modify: `src/planner/constants.test.ts`
- Create: `src/planner/bootstrapMappers.test.ts`
- Modify: `src/planner/bootstrapMappers.ts`
- Modify: `src/hooks/usePlannerDayState.ts` (the inline mapping in `refreshEventsFromStore`)
- Modify: `src/planner/types.ts` (client `EventInput`)
- Modify: `src/types.ts` (`FixedEvent`)

**Interfaces:**
- Consumes: the existing `localDateIso(date: Date): string` in `src/planner/constants.ts`.
- Produces: `addDaysIso(dateIso: string, days: number): string` in `src/planner/constants.ts`, which is calendar-day arithmetic on local dates and is DST-safe.
- Produces three new optional fields on `FixedEvent`: `source?: "import"`, `calendarKey?: string` and `externalId?: string`. An absent `source` means the event was added by hand.
- Produces: client `EventInput` gains `imported: boolean`.
- Produces: `mapStoreEventsToClientRows` sets `startTime`/`endTime` with `timeInputFromIso` (local HH:MM) and `imported: event.source === "import"`. The real fix here is the `slice(11, 16)` bug, which shows UTC times in the side event list.

- [ ] **Step 1: Write failing tests.**
  - In `src/planner/constants.test.ts`, add:

```ts
it("adds days across the DST change and year end", () => {
  expect(addDaysIso("2026-10-31", 1)).toBe("2026-11-01");
  expect(addDaysIso("2026-10-31", 2)).toBe("2026-11-02");
  expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDaysIso("2026-11-29", 0)).toBe("2026-11-29");
});
```

  - In a new `src/planner/bootstrapMappers.test.ts`, set `process.env.TZ = "America/Los_Angeles"` at the top of the file and add:

```ts
it("maps stored UTC event times to local HH:MM", () => {
  const [row] = mapStoreEventsToClientRows([{ id: "e1", dayPlanId: "d", title: "Standup",
    startTimeIso: "2026-11-29T17:00:00.000Z", endTimeIso: "2026-11-29T17:30:00.000Z" }]);
  expect(row).toMatchObject({ startTime: "09:00", endTime: "09:30", imported: false });
});
it("flags imported events", () => {
  const [row] = mapStoreEventsToClientRows([{ id: "e2", dayPlanId: "d", title: "Sync",
    startTimeIso: "2026-11-29T18:00:00.000Z", endTimeIso: "2026-11-29T18:30:00.000Z",
    source: "import", calendarKey: "me@example.com", externalId: "u1|2026-11-29T18:00:00.000Z" }]);
  expect(row?.imported).toBe(true);
});
```

- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx vitest run src/planner`. Expected: FAIL (`addDaysIso` not exported; mapper returns UTC `17:00`).
- [ ] **Step 3: Implement the changes.**
  - Add `addDaysIso` to `src/planner/constants.ts`.
  - Add the `FixedEvent` fields and the client `imported` flag.
  - Update the mapper. Make `refreshEventsFromStore` reuse the same per-event mapping, keeping its `clientId` preservation, rather than its own `slice(11, 16)` copy.
- [ ] **Step 4: Run the tests and confirm they pass.** Run `npx vitest run`. Expected: all PASS. Then run `npm run build`. Expected: no type errors.
- [ ] **Step 5: Commit.** `feat(planner): add day arithmetic and imported-event fields; show local event times`

---

### Task 2: Calendar file reading

**Files:**
- Modify: `package.json` and `package-lock.json` (`npm install fflate`)
- Create: `src/calendarImport/types.ts`
- Create: `src/calendarImport/readCalendarFile.ts`
- Create: `src/calendarImport/readCalendarFile.test.ts`

**Interfaces:**
- Produces, in `types.ts`:

```ts
export interface CalendarSource {
  key: string;               // stable id used for picks + per-calendar replacement
  name: string;              // shown in the checklist
  ownerEmail: string | null; // used to detect declined; null when unknown
  icsText: string;
}
export interface ImportInput {
  calendarKey: string;
  externalId: string;   // `${UID}|${original occurrence start as UTC ISO}`. Not calendar-scoped
  dateIso: string;      // local day this clipped piece belongs to
  title: string;
  startTimeIso: string; // UTC toISOString
  endTimeIso: string;
}
export class CalendarFileError extends Error {}
```

- Produces: `readCalendarFile(fileName: string, bytes: Uint8Array): CalendarSource[]`, which throws `CalendarFileError`.

Rules:
- **Zip:** detect it by the `PK\x03\x04` signature, not the extension. Every entry ending in `.ics` is one source.
- **Zip entry names:** Google names entries `<calendar name>_<calendar id>.ics`. Split at the **last** `_`. The `key` is the calendar id and the `name` is the part before the `_`. `ownerEmail` is the id when it contains `@`.
- **Single `.ics`:** `name` is `X-WR-CALNAME`, falling back to the filename. `key` and `ownerEmail` are taken from the filename when it follows the same `<name>_<id>.ics` pattern. Otherwise `key` is `name` and `ownerEmail` is `null`.
- **Errors:** throw `CalendarFileError` when nothing contains `BEGIN:VCALENDAR`.

- [ ] **Step 1: Write failing tests.** Build zips in-test with `fflate.zipSync` from synthetic ICS strings.
  - `reads each .ics entry of a Google export zip`: entries `Work Stuff_me@example.com.ics` and `Family_fam123@group.calendar.google.com.ics` give keys `me@example.com` and `fam123@group.calendar.google.com`, names `Work Stuff` and `Family`, and ownerEmail equal to the key.
  - `splits on the last underscore`: `My_Team_cal@x.com.ics` gives name `My_Team` and key `cal@x.com`.
  - `reads a single .ics without an id in its name`: `basic.ics` with `X-WR-CALNAME:Ryan` gives name `Ryan`, key `Ryan`, ownerEmail `null`.
  - `rejects a non-calendar file`: a zip of `notes.txt`, or bytes of `"hello"`, throws `CalendarFileError`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx vitest run src/calendarImport/readCalendarFile.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `readCalendarFile`** using `unzipSync` and `strFromU8` from `fflate`.
- [ ] **Step 4: Run the tests and confirm they pass.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(import): read Google Calendar export zips and .ics files`

---

### Task 3: Expand and filter events into day pieces

**Files:**
- Modify: `package.json` and `package-lock.json` (`npm install ical.js`)
- Create: `src/calendarImport/extractEvents.ts`
- Create: `src/calendarImport/extractEvents.test.ts`

**Interfaces:**
- Consumes: `CalendarSource`, `ImportInput`, `CalendarFileError` (Task 2), and `addDaysIso` (Task 1).
- Produces: `extractImportInputs(sources: CalendarSource[], opts: { dates: string[]; includeFree: boolean; fallbackOwnerEmail: string | null }): ImportInput[]`.
  - `dates` are the 7 local day keys.
  - The result is sorted by `startTimeIso`.

Rules, in order:
1. **Group VEVENTs by UID.** Pass each master its own RECURRENCE-ID exceptions only (`new ICAL.Event(master, { exceptions, strictExceptions: true })`). Iterate occurrences from the window start and stop past the window end.
2. **Skip** all-day events, `STATUS:CANCELLED` events (series or exception) and occurrences entirely outside the window.
3. **Detect the owner's response.** The owner email is `source.ownerEmail ?? fallbackOwnerEmail`, matched case-insensitively against each ATTENDEE's `mailto:` value. Never match on `CN`. If the owner is unknown, nothing counts as declined.
4. **Dedupe across calendars.** Pieces with the same `externalId` appear once: keep the first source's copy, but drop the event if **any** copy is declined.
5. **Apply the free rule.** A free event (`TRANSP:TRANSPARENT`) is dropped unless `includeFree` is set.
6. **Clip** each occurrence to every window day it overlaps. Day bounds are `new Date(\`${dateIso}T00:00:00\`)` up to the next day's local midnight.
7. **Title.** The title is the trimmed `SUMMARY`, or `"Busy"` when it is empty.

- [ ] **Step 1: Write failing tests.** Use synthetic ICS text in the test file, with `process.env.TZ = "America/Los_Angeles"`, `dates` starting `2026-11-29`, and owner `me@example.com`.
  - `imports a timed meeting with UTC times`: 17:00Z–17:30Z on 11-29 gives one piece, dateIso `2026-11-29`, `startTimeIso "2026-11-29T17:00:00.000Z"`.
  - `lands an evening-local meeting on its local day`: 2026-11-30T04:00Z (8 PM PST on the 29th) gives dateIso `2026-11-29`.
  - `skips all-day, cancelled, and declined events`: three such VEVENTs give `[]`.
  - `imports tentative and needs-action meetings`.
  - `drops free events only when includeFree is off`: the same file gives 1 piece with `includeFree: true` and 0 with `false`.
  - `titles an untitled event Busy`.
  - `clips an overnight event into both days`: 11-29 22:00 to 11-30 02:00 local gives two pieces, with the first ending at `new Date("2026-11-30T00:00:00").toISOString()`.
  - `uses local midnights on the 25-hour DST day`: with dates starting `2026-11-01`, an event 23:30 on 11-01 to 00:30 on 11-02 local ends its first piece at local midnight of 11-02.
  - `expands a weekly series with an EXDATE and a moved instance`: a weekly RRULE from 11-23 has an EXDATE on 12-01, and a RECURRENCE-ID moves the 11-29 instance to 11-30 10:00. Expected: no piece on 11-29, one at 10:00 local on 11-30, none on 12-01, and the `externalId` of the moved piece keeps the *original* start.
  - `does not attach another series' exception`: series A plus a RECURRENCE-ID VEVENT for UID B (whose master is B, on another day) leaves A's occurrences unchanged.
  - `dedupes a meeting present in two calendars and honors a decline in either`: the same UID and start appear in two sources, accepted in one and declined in the other, giving `[]`. With both accepted, it gives one piece with the first source's `calendarKey`.
  - `uses the fallback email when the source has none`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx vitest run src/calendarImport/extractEvents.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `extractImportInputs`.** Wrap `ICAL.parse` failures in `CalendarFileError`.
- [ ] **Step 4: Run the tests and confirm they pass.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat(import): expand and filter calendar events into day pieces`

---

### Task 4: Merge imported events into a day

**Files:**
- Create: `src/calendarImport/mergeImported.ts`
- Create: `src/calendarImport/mergeImported.test.ts`

**Interfaces:**
- Consumes: the `FixedEvent` import fields (Task 1) and `ImportInput` (Task 2).
- Produces: `mergeImportedEvents(args: { existing: FixedEvent[]; incoming: ImportInput[]; replacedCalendarKeys: ReadonlySet<string>; dismissedExternalIds: ReadonlySet<string>; dayPlanId: string; newId: () => string }): { events: FixedEvent[]; removedIds: string[] }`.
  - `incoming` must already be filtered to this day.
  - `replacedCalendarKeys` holds every calendar in the uploaded file, ticked or not.

Rules:
- **Manual events** are returned unchanged.
- **Incoming events** (deduped by `externalId`, dismissed ones dropped) are matched to existing imported events by `externalId`, in **any** calendar:
  - **Matched:** update `title`, times and `calendarKey`, keeping `id`.
  - **Unmatched:** insert as `source: "import"` with a new id.
- **Existing imported events with no incoming match:**
  - **In a replaced calendar:** removed, and their ids returned in `removedIds`.
  - **Otherwise:** kept.

- [ ] **Step 1: Write failing tests.**
  - `keeps manual events untouched`.
  - `updates a matched event in place and keeps its id`.
  - `removes events of a replaced calendar that are no longer present`, with `removedIds` containing that id.
  - `keeps events of a calendar that was not in the file`.
  - `removes all events of a calendar that is in the file but unticked`: it is in `replacedCalendarKeys` with no incoming events.
  - `does not re-add a dismissed event`.
  - `moves an event to another calendar without duplicating it`: the existing event is in calendar A (not replaced), and the incoming one has the same `externalId` in calendar B. Expected: one event, same id, `calendarKey` B.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx vitest run src/calendarImport/mergeImported.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `mergeImportedEvents`.**
- [ ] **Step 4: Run the tests and confirm they pass.** Run `npx vitest run` and `npm run build`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit.** `feat(import): merge imported events into a day without touching manual ones`

---

### Task 5: dayStore import, pending days, and imported-event rules

**Files:**
- Modify: `src/storage/local.ts` (`StorageKeys`)
- Modify: `src/dayStore.ts`
- Modify: `src/dayStore.test.ts`
- Modify: `docs/architecture.md` (storage layout, plus a migration note)

**Interfaces:**
- Consumes: `ImportInput` (Task 2), `mergeImportedEvents` (Task 4) and `addDaysIso` (Task 1).
- Produces: `StorageKeys.calendarImport = "pomDay.calendarImport"`, storing:

```ts
export interface CalendarImportRecord {
  calendarPicks: Record<string, boolean>; // calendar key -> ticked
  includeFree: boolean;                   // default true
  ownerEmail: string | null;
  lastImportedAt: string | null;          // ISO
  pending: Record<string, ImportInput[]>; // future dateIso -> pieces; past dates pruned on every read/write
}
```

- Produces: `DayBundle` gains `dismissedImportIds?: string[]`. An absent value means `[]`, so there is no schema bump.
- Produces these new `dayStore` methods:
  - `getCalendarImportRecord(): Promise<CalendarImportRecord>` returns the defaults when the key is absent.
  - `saveCalendarImportPrefs(prefs: Pick<CalendarImportRecord, "calendarPicks" | "includeFree" | "ownerEmail">): Promise<void>`
  - `importCalendarEvents(todayIso: string, pieces: ImportInput[], replacedCalendarKeys: string[], plannerWindow: PlannerWindowInput): Promise<{ result: PlannerResult; todayCount: number }>`:
    - **Today:** merges today's pieces into today's bundle, strips timeline blocks for `removedIds` (`stripTimelineBlocksForEvent`) and runs `generateAndPersist`.
    - **Future days:** for each later window date, sets `pending[date] = (pending[date] ?? []).filter(p => !replaced.has(p.calendarKey)).concat(piecesFor(date))`.
    - **Status:** sets `lastImportedAt`.
  - `applyPendingImport(dateIso: string, plannerWindow: PlannerWindowInput): Promise<{ applied: boolean }>` merges `pending[dateIso]` into that day's bundle, treating all of its calendar keys as replaced, then deletes the entry. It regenerates only if the bundle's timeline was non-empty, because bootstrap generates when the timeline is empty.
  - `removeImportedEvents(todayIso: string, plannerWindow: PlannerWindowInput): Promise<PlannerResult>` removes `source === "import"` events from today, clears today's `dismissedImportIds`, empties `pending`, clears `lastImportedAt` and regenerates.
  - `countImportedEvents(dateIso: string): Promise<number>`
- Produces these changed behaviors:
  - `removeFixedEventById` appends an imported event's `externalId` to `dismissedImportIds`.
  - `clearDay` keeps `source === "import"` events.
  - `updateTimelineEvent` and `promoteFixedEventToRecurringTemplate` return `{ ok: false }` for imported events.

- [ ] **Step 1: Write failing tests** in `src/dayStore.test.ts`, reusing its `MemoryStorage` and `WINDOW`. Use `DAY = "2026-11-28"` and the pieces for `DAY` and `DAY+1`.
  - `importCalendarEvents puts today's pieces on the timeline as fixed_event blocks`.
  - `importCalendarEvents parks later days in pending instead of creating their bundles`: `localStorage` has no `pomDay.day.2026-11-29` key.
  - `re-import updates in place and keeps the fixed event id`.
  - `re-import keeps completed pomodoros and the active timer block`: a block is completed and the timer is set on another, then a new piece overlaps both. Both survive.
  - `applyPendingImport adds the day's imported events once and clears its pending entry`: a second call returns `applied: false`.
  - `deleting an imported event keeps it gone after re-import`.
  - `removeImportedEvents clears imports, dismissals and pending, so the next import brings the event back`.
  - `clearDay keeps imported events and removes manual ones`.
  - `imported events cannot be moved, renamed or made recurring`: `updateTimelineEvent` and `promoteFixedEventToRecurringTemplate` return `{ ok: false }`.
  - `getCalendarImportRecord defaults includeFree to true`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `npx vitest run src/dayStore.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the new methods and the behavior changes in `src/dayStore.ts`.
- [ ] **Step 4: Run the tests and confirm they pass.** Run `npx vitest run` and `npm run build`. Expected: PASS.
- [ ] **Step 5: Update `docs/architecture.md`.**
  - **Storage layout:** document `pomDay.calendarImport`, the new optional `FixedEvent` fields and `dismissedImportIds`.
  - **Migration note:** all of these are optional, existing data needs no changes, and `schemaVersion` stays 1.
- [ ] **Step 6: Commit.** `feat(store): import calendar events into today and pending days`

---

### Task 6: Import flow in the Options menu

**Files:**
- Create: `src/calendarImport/ImportCalendarDialog.tsx`
- Create: `src/hooks/useCalendarImport.ts`
- Modify: `src/OptionsMenu.tsx`
- Modify: `src/App.tsx`
- Modify: `src/hooks/useDayBootstrap.ts`
- Modify: `src/index.css`
- Modify: `docs/product-requirements.md`
- Modify: `docs/adr/0001-host-on-vercel-hobby-without-ads.md`

**Interfaces:**
- Consumes: `readCalendarFile` (Task 2), `extractImportInputs` (Task 3), the `dayStore` methods (Task 5), `PLANNER_DATE_ISO` and `addDaysIso` (Task 1), and `planner.refreshEventsFromStore` / `refreshTimelineAndRelated`.
- Produces: `useCalendarImport(args: { dayStartTime: string; dayEndTime: string; setTimer: Dispatch<SetStateAction<TimerSession | null>>; refreshEventsFromStore: () => Promise<void>; refreshTimelineAndRelated: (setTimer: Dispatch<SetStateAction<TimerSession | null>>) => Promise<void>; setUnscheduledCount: Dispatch<SetStateAction<number>> })`, which returns:

```ts
{ status: { lastImportedAt: string | null; todayCount: number };
  chooseFile: (file: File) => Promise<void>;           // reads + opens dialog, or sets error
  dialog: null | { sources: CalendarSource[]; picks: Record<string, boolean>; includeFree: boolean; needsEmail: boolean; ownerEmail: string };
  updateDialog: (patch: Partial<{ picks: Record<string, boolean>; includeFree: boolean; ownerEmail: string }>) => void;
  confirmImport: () => Promise<void>;
  cancelImport: () => void;
  removeImported: () => Promise<void>;
  error: string | null; clearError: () => void }
```

Behavior:
- **Opening the dialog:** `chooseFile` reads the file with `file.arrayBuffer()`. Picks default to the remembered value, or **ticked** for calendars never seen before. `needsEmail` is true when any ticked source has `ownerEmail === null` and no email is remembered.
- **Confirming:** `confirmImport` saves prefs, extracts pieces for the 7 dates from `PLANNER_DATE_ISO`, and calls `importCalendarEvents` with `replacedCalendarKeys` = **every** source key in the file. Then it refreshes events and the timeline.
- **Errors:**
  - A `CalendarFileError` shows "That file isn't a calendar export. In Google Calendar, use Settings › Import & export › Export."
  - No events in the window, across all ticked calendars, shows "No timed events found for the next 7 days." The import still runs, so stale imported events are cleared.
- **The dialog** shows the calendar checklist (only when there is more than one source), the "Include events marked free" checkbox, the optional email field when `needsEmail`, and Import/Cancel buttons. It is modeled on `CalendarSlotEventModal.tsx`.
- **The Options menu** gets:
  - a hidden `<input type="file" accept=".ics,.zip,text/calendar,application/zip">` behind "Import calendar…";
  - the status line, when `lastImportedAt` is set;
  - "Remove imported events", which asks with `window.confirm`.
- **Bootstrap:** `useDayBootstrap.loadDay` calls `dayStore.applyPendingImport(dateIso, window)` once the day-boundary defaults are known, **before** it reads events and the timeline.

- [ ] **Step 1: Implement the dialog, the hook, the menu items and the bootstrap call.**
- [ ] **Step 2: Run the checks.** Run `npm run lint`, `npx vitest run` and `npm run build`. Expected: clean.
- [ ] **Step 3: Verify by hand in the running app.** Run `npm run dev` (use the `run` skill). Use a synthetic zip with two calendars that covers today and tomorrow, and check:
  - the checklist appears;
  - unticking a calendar drops its events;
  - free toggling works;
  - the status line shows the right count;
  - "Remove imported events" clears them;
  - a `.txt` file shows the error.

  Then change the system date, or set `pending` for today in devtools, reload, and confirm the pending events appear. The user may also try their own real export locally. Never copy it into the repo.
- [ ] **Step 4: Update the docs.**
  - **PRD:** move "import from an `.ics` calendar file (Google Calendar export)" into scope. Keep "Calendar API sync" as a non-goal.
  - **ADR 0001:** in Consequences, replace "When calendar import needs accounts and sync, add the database separately" with a note that file import (this spec) needs no database, and that a database comes back only if live sync is pursued.
- [ ] **Step 5: Commit.** `feat(ui): import calendar files from the Options menu`

---

### Task 7: Lock imported events in the UI

**Files:**
- Modify: `src/planner/DayCalendar.tsx`
- Modify: `src/planner/TimerColumn.tsx:232-262`
- Modify: `src/App.tsx`
- Modify: `src/index.css`

**Interfaces:**
- Consumes: client `EventInput.imported` (Task 1).
- Produces: a new `DayCalendar` view prop, `importedEventIds: ReadonlySet<string>`, built in `App.tsx` from `planner.events.filter(e => e.imported).map(e => e.serverId)`.

For a `fixed_event` block whose `sourceEventId` is in the set:
- **No move drag:** `onPointerDown` is undefined and the block gets no `calendar-block-drag-zone` class.
- **No resize handle.**
- **No Recurring or Edit buttons.**
- **Remove stays.**
- **Marking:** add class `calendar-block-imported` and `title="Imported from your calendar file"`.

In `TimerColumn`'s "Calendar events" list, imported rows hide "Make recurring" and keep "Remove".

- [ ] **Step 1: Implement the prop, the gating and a subtle `calendar-block-imported` style** in `index.css`, for example a dashed left border in the existing event palette.
- [ ] **Step 2: Run the checks.** Run `npm run lint`, `npx vitest run` and `npm run build`. Expected: clean.
- [ ] **Step 3: Verify by hand in the running app.**
  - An imported block can't be dragged or resized, and shows no pencil or repeat icon.
  - Remove deletes it, and it stays gone after re-importing the same file.
  - A manual event next to it still drags and resizes.
- [ ] **Step 4: Commit.** `feat(ui): lock imported events' times in the calendar`
