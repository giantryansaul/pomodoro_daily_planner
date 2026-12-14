# Calendar file import (.ics / Google export zip): design

Date: 2026-11-29
Status: draft, reviewed, awaiting approval
Background research: [docs/research/google-calendar-import.md](../../research/google-calendar-import.md). Sections 7 and 7a cover Google's export format, checked against a real export.

## Intent

The user wants their real calendar inside Pom Day so they can **plan their pomodoros around it**. Today every meeting has to be re-typed as a fixed event by hand. Signing in to Google was considered and dropped: it needs a Google Cloud project, a consent screen and, eventually, Google's app review. The user wanted something with no setup.

The chosen route: the user exports their calendar from Google Calendar (a `.zip`, or a single `.ics`) and picks the file in Pom Day. Pom Day reads it entirely in the browser and turns the relevant events into **imported events** (see [GLOSSARY.md](../../../GLOSSARY.md)). Nothing touches the network.

## Goals

- One upload fills **today plus the next 6 days** (7 days in all) with imported events. Each morning already has its events, and the user only re-uploads when their calendar changes.
- Imported events behave like fixed events: the planner schedules focus and break blocks around them.
- **Re-uploading is safe.** It updates imported events in place and never touches events added by hand or finished pomodoros.
- Works with the file Google's main **Export** button produces (a zip with one `.ics` per calendar) and with a single calendar's `.ics`.

## Non-goals

- Live sync, Google sign-in, or any network call. The PRD's "no required network access" rule stays as it is.
- Writing back to Google.
- Supporting non-Google `.ics` sources specifically. They may well work, since the format is standard, but nothing is tuned for them.
- Days beyond the 7-day window, and past days.
- Showing all-day events.
- Settings to filter individual event types beyond the one "free" option below.

## Anti-goals (failure even if it "works")

- A re-upload wipes or duplicates events the user added by hand, or rewrites completed pomodoros.
- An import lands events on the wrong day, either because of the existing "today" bug or because of time-zone or format mismatches.
- The user's calendar contents are committed, logged, or sent anywhere.

## Decided behavior

### Getting the file in
- **Where:** an **"Import calendar…"** item in the existing Options menu (`src/OptionsMenu.tsx`, next to Day start/end, Reset day and Clear day). It opens a file picker that accepts `.zip` and `.ics`.
- **Which calendars:** if the file contains more than one calendar, a small dialog lists them with checkboxes so the user picks which to import. The list uses the calendar name, which is the part of the zip entry name before the `_`. Pom Day **remembers the picks** for next time. A calendar with no events in the window may be hidden or shown greyed out (builder's call).
- **Free meetings option:** the same import dialog has a checkbox, **"Include events marked free"**. The user explicitly asked for this: their lunches are usually marked free and they want them imported. Google often marks accepted meetings free too. *My call:* the checkbox defaults **on** and remembers its last value. A single-calendar `.ics` still shows the dialog, because of this checkbox.

### Which events become imported events
For each event occurrence that falls on one of the 7 days:

| Event | Result |
|---|---|
| All-day (`DTSTART;VALUE=DATE`) | Skipped |
| User **declined** it | Skipped |
| `STATUS:CANCELLED` (series or single instance) | Skipped |
| Marked free (`TRANSP:TRANSPARENT`) | Imported only if "Include events marked free" is on |
| Tentative, not yet answered, accepted, or no attendees | Imported |
| No title | Imported with the title **"Busy"** |
| Spans midnight or runs past the day | Cut to fit each day it covers |

- **Repeating events** are expanded, including exceptions and removed instances (RRULE, EXDATE, RECURRENCE-ID).
- **Detecting "declined":** find the ATTENDEE whose `mailto:` equals the calendar id, which comes from the zip entry name after the `_`, and read its PARTSTAT. For a primary calendar that id is the user's email. Match on `mailto`, never on `CN`.
- **When the calendar id isn't known** (a single `.ics` whose filename doesn't carry it): ask once for the user's Google email and remember it. If they skip the question, declined events are imported. That's acceptable, because the user can delete them.

### Re-uploading
Replacement is **per calendar**. The user decided this in review.
- **Ticked calendars:** an upload replaces the imported events of each calendar the user **ticked** in it.
- **Unticked calendars:** a calendar that is in the file but unticked has its imported events **removed**.
- **Calendars missing from the file:** for example, the user uploads only one calendar's `.ics`. Their imported events are **left alone**.
- **Consequence:** each stored imported event must record which calendar it came from.

Within each replaced calendar, across the 7 days, events are matched per occurrence:
- **Changed in the file:** the imported event updates in place and keeps its identity, so timeline links survive.
- **New in the file:** it is added.
- **No longer in the file:** for example deleted in Google, or newly declined. It is removed.
- **Untouched:** events added by hand, recurring calendar events, and completed pomodoros.

**Same meeting in two calendars** (*my call*): if one meeting appears in two imported calendars (same UID and same occurrence start), it shows **once**. If the user declined it in either copy, it is skipped. Deleting it in Pom Day hides it whichever calendar it came through.

### Clear day and Reset day
The user decided this in review.
- **Clear day** leaves imported events in place, since the meetings are still happening. It still clears tasks, events added by hand and the plan, as it does today.
- **Reset day** already keeps fixed events, and that doesn't change.
- **The only ways to get rid of imported events** are "Remove imported events" and deleting them one at a time.
- **Code change:** `clearDay` in `src/dayStore.ts` currently sets `fixedEvents = []` and needs to change accordingly.

### Editing imported events in Pom Day
- **Time is locked.** Move, resize, rename and "make recurring" are not offered for imported events.
- **Delete is allowed**, for a meeting the user is skipping, and is **remembered for that day** so a re-upload doesn't bring it back.

### After every import
- The day's plan rebuilds immediately, the same way `regenerateTimeline` does: finished pomodoros and a running timer are kept.
- Future days within the window get their imported events stored, so they're ready when the user opens that day. *Builder's call:* whether future days' plans are generated at import time or when the day is opened.

### Status and removal
The Options menu shows a status line and a removal link:
- **Status line:** for example "Imported Nov 29, 9:02 AM · 6 events today".
- **Remove imported events:** clears imported events from **all** calendars on today and the stored upcoming days, plus the remembered deletions, then rebuilds today's plan.

## Fixes included in this work

1. **"Today" uses the UTC date.** `PLANNER_DATE_ISO` in `src/planner/constants.ts:5` is `new Date().toISOString().slice(0, 10)`. West of UTC it switches to tomorrow in the evening. It must use the local date, and the same applies to anything else that derives a day key from UTC.
2. **Mixed time formats.**
   - **Local-naive strings:** `${dateIso}T${hh:mm}:00`, used in `planner.ts`, `dayStore.ts` and others.
   - **UTC `toISOString()` strings:** used in other paths in `dayStore.ts` and `planner/time.ts`.
   - **Why it matters:** `eventKey()` in `dayStore.ts` dedupes on the raw string, so imported events must use one consistent format.
   - **Builder's call:** whether to normalize the whole codebase to one format or only guarantee consistency for imported events plus whatever comparisons the merge needs.
3. **Docs:**
   - **`docs/product-requirements.md`:** move "import from an `.ics` calendar file" into scope. "Calendar API sync" stays a non-goal.
   - **`docs/adr/0001-host-on-vercel-hobby-without-ads.md`:** its Consequences say calendar import will need a database. This design needs none, so correct that line (amend, or add a note pointing here).
   - **`docs/architecture.md`:** the storage-shape and migration notes, per its "Definition of done evidence".

## Constraints

- **Browser-only and offline.** All parsing happens in the browser. Provider data is mapped into Pom Day's own types and **never stored raw** (`docs/architecture.md`, "Integration-ready design points").
- **Storage access goes through `dayStore`.** It is the only module that touches `localStorage`; `App.tsx` never does.
- **File sizes.** An export carries the calendar's full history, and a busy calendar could be several MB. Only the 7-day window is kept.
- **Libraries.** The research points to **`ical.js`** (MPL-2.0, about 23 KB gzipped) for parsing and recurrence expansion, and **`fflate`** (MIT) for unzipping. Known `ical.js` pitfall: by default an event picks up *every* RECURRENCE-ID exception in the file regardless of UID, so group exceptions by UID yourself.
- **Storage shape changes need a migration note.** The current schema version is 1 (`src/storage/local.ts`).
- **The user's export is private.** Never commit it, copy it into the repo, or use it as a fixture. Test fixtures must be synthetic.

## Left to the builder

- **Data model.** One proposal: `FixedEvent` gains optional `source` and `externalId` fields (absent means added by hand), and a new `dayStore` merge function, leaving `replaceEvents` for manual edits.
  - **Per-occurrence id:** UID plus the occurrence's original start (RECURRENCE-ID for exceptions), scoped by calendar.
- **Where the remembered things live:** calendar picks, the "include free" value, the user's email for the fallback, the per-day deletions and the last-import time. Each needs a key under `pomDay.*`.
- **How imported events look in the calendar view.** At minimum they must be visibly not draggable or resizable. A subtle "imported" marker is optional.
- **Code layout.** For example, a pure adapter module turning file contents into `EventInput`-like values, separate from the UI and from `dayStore`.
- **Overlaps.** What happens when an imported event overlaps the default "Lunch" recurring calendar event or a manual event. The existing conflict handling is acceptable for v1.
- **Error messages** for unreadable files, zips with no calendars, and files with no events in the window.
