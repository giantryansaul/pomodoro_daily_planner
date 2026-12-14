# Research: importing Google Calendar events into Pom Day

Researched 2026-11-28 against primary sources (Google Identity / Calendar / Cloud docs, Vercel docs, library repos). Claims I could not confirm from a primary source are marked **[unverified]**. A few behaviors were checked by probing live endpoints with `curl`; those are marked **[probed 2026-11-28]**.

Scope: read-only import, Google to Pom Day, one day at a time.

## TL;DR

1. **Ship `.ics` file upload first.** It needs no network, no Google Cloud project and no verification, so it fits the PRD's "frontend-only, no required network access" requirement as it stands. The cost is that the import is manual and you have to expand RRULE recurrences yourself, which means adding a parser such as `ical.js` (MPL-2.0, zero dependencies).
2. **For live import, use the GIS token client (`initTokenClient`) with `calendar.events.readonly`**, with `fetch` calling `events.list` straight from the browser. Google's own Calendar JS quickstart is browser-only and works this way. There is no refresh token: each access token is short-lived and the user re-authorizes through a popup. That is fine for an "Import today" button.
3. **Calendar read scopes are *sensitive*, not restricted.** A personal or small-audience app can stay unverified: in Testing (up to 100 test users, consent expires after 7 days), in Personal mode, or as a limited-audience app with fewer than 100 users. No paid CASA security assessment is needed. Public launch needs sensitive-scope verification: privacy policy, domain verification and a demo video, taking up to about 10 days, with no Google fee.
4. **Skip the secret-ICS-URL proxy.** Google's ICS feed sends no CORS headers, so a proxy is required, and that proxy would end up handling a bearer-equivalent secret URL. It is the worst privacy trade-off of the four.
5. **Defer the backend auth-code flow** until background sync or multi-day sync is a real requirement.
6. **Either import path needs a small data-model change.** Add `source` and `externalId` to `FixedEvent`, plus a merge-by-source `dayStore` function, so a re-import doesn't clobber manual events or break timeline links.

**Product tension:** `docs/product-requirements.md` lists "Calendar API sync/import" as a v1 non-goal and requires "no required network access". ICS upload complies with both. OAuth import adds an *optional* network feature, so the PRD needs an explicit amendment: the planner must keep working offline and without Google.

## Comparison

| Approach | Setup effort | User friction | Offline-compat | Verification burden | Privacy |
|---|---|---|---|---|---|
| **GIS token client** (browser OAuth) | Medium. Cloud project, Web OAuth client with JS origins, consent screen, about 150 LOC adapter | Popup consent on first use. Popup again once the token expires (no refresh token) | Planner yes; import needs network | Sensitive scope. Unverified is OK for Personal mode, Testing (≤100 test users, 7-day consent) or <100 users. Public launch needs sensitive verification (no CASA) | Data goes browser to Google only. Token held in memory. No third-party server |
| **`.ics` file upload** | Medium. Parser dependency plus RRULE/EXDATE/RECURRENCE-ID/VTIMEZONE handling | High. Desktop-only export, download, (unzip), upload, repeated every time | **Full**, zero network | None | Best. Nothing leaves the device |
| **Secret ICS URL via Vercel proxy** | Medium. `api/` function plus a parser | Low after pasting the URL once | Import needs network | None from Google, but you are handling a secret credential | **Worst.** The secret URL (full calendar read access) passes through or is stored by your server and sits in `localStorage` |
| **Backend auth-code flow** (Vercel function) | High. Functions, client secret, encrypted refresh-token storage (needs a DB), session/CSRF, revocation | Lowest. Consent once, silent refresh | Import needs network | Same sensitive-scope rules, plus a stronger privacy-policy story because you *store* tokens | Your server holds long-lived refresh tokens for user calendars |

## 1. Auth options for a no-backend SPA

**Token model vs code model.**
- GIS has two flows. The token model (implicit flow) needs no backend, gives no refresh token and needs "the user present". The code model (auth-code flow) needs a backend "for endpoint hosting and storage", returns a refresh token and "supports offline use". Google recommends the code flow "because it provides a more secure flow". (https://developers.google.com/identity/oauth2/web/guides/choose-authorization-model)
- In the token model, consent is required "For every token request, including replacing expired tokens". (same page)
- GIS overview: "Automatic refresh of expired access tokens has been removed". The code flow is "also known as offline access" and yields an access token *and* a refresh token. (https://developers.google.com/identity/oauth2/web/guides/overview)
- **Confirmed: a pure SPA gets no refresh token.** The token model never issues one, and the code model hands its code to "your backend platform", which "exchanges this code per-user for access and refresh tokens" and "securely stores refresh tokens". (https://developers.google.com/identity/oauth2/web/guides/use-code-model)

**Using the token client.**
- `initTokenClient({client_id, scope, callback})` is followed by `requestAccessToken()`. "A user gesture triggers the token flow". The docs describe no silent renewal: get a new token by calling `requestAccessToken()` again from a user action. (https://developers.google.com/identity/oauth2/web/guides/use-token-model)
- `revoke(token)` removes consent for all scopes. Granular consent lets a user un-tick scopes, so check with `hasGrantedAllScopes()`. (same page)

**`prompt` values** (https://developers.google.com/identity/oauth2/web/reference/js-reference):
- The default is `select_account`.
- `''`: "The user will be prompted only the first time your app requests access".
- `none`: "Don't display any authentication or consent screens".
- `consent`: re-prompt for consent.
- `login_hint`: when it succeeds, "account selection is skipped".
- `error_callback` receives `popup_failed_to_open`, `popup_closed` or `unknown`.

Google's Calendar quickstart uses `prompt: 'consent'` the first time and `prompt: ''` afterwards. (https://developers.google.com/workspace/calendar/api/quickstart/js)

**Token lifetime.**
- "Token lifetimes are set by Google … the exact duration may vary". (https://developers.google.com/identity/oauth2/web/guides/how-user-authz-works)
- The `TokenResponse.expires_in` field is "The lifetime in seconds of the access token". (js-reference)
- The implicit-flow page's examples show `expires_in: 3600`. (https://developers.google.com/identity/protocols/oauth2/javascript-implicit-flow)

Design for an unknown TTL of about an hour: keep `expires_in` in memory, and on a 401 or expiry show "Reconnect Google".

**[unverified]** Whether `requestAccessToken({prompt: ''})` still flashes a popup window when consent already exists, and whether it works without a user gesture (popup blockers). The docs only say a user gesture triggers the flow.

**Implicit flow status.** The raw-endpoint implicit-flow page now carries this banner:
- "considered insecure for browser-based single-page applications"
- "you should use the Authorization Code flow with PKCE instead"
- direct use is "provided only for legacy support" (https://developers.google.com/identity/protocols/oauth2/javascript-implicit-flow)

GIS's token model is still documented and supported, and it is what the Calendar JS quickstart uses. I found no deprecation date for it. **[unverified]** whether one is planned.

**PKCE in the browser with a "Web application" client and no secret.**
- **Not documented by Google, so treat it as unsupported.** GIS's code model and the web-server guide never mention PKCE, and the web-server code exchange includes `client_secret`. (https://developers.google.com/identity/protocols/oauth2/web-server)
- Google's token endpoint *does* answer CORS preflights for arbitrary origins **[probed 2026-11-28]**, so the obstacle is the secret, not CORS.
- Community reports and a Google representative quoted on a forum say Web-application clients still require `client_secret` even with PKCE. These are secondary sources (https://discuss.google.dev/t/authorization-code-flow-without-client-secret/168113), so the claim is **[unverified]** against first-party docs.
- Putting a Web client's secret in a static bundle defeats its purpose.

## 2. Scopes and verification

The Calendar scope list (https://developers.google.com/workspace/calendar/api/auth) and the scopes `events.list` accepts (https://developers.google.com/workspace/calendar/api/v3/reference/events/list) compare as follows:

| Scope | Description (Google) | Can call `events.list`? | Notes |
|---|---|---|---|
| `calendar.events.readonly` | "View events on all your calendars." | Yes | **Recommended**: narrowest scope that returns titles and times for all calendars |
| `calendar.readonly` | "See and download any calendar you can access" | Yes (also `calendarList.list`) | What the quickstart uses. Broader |
| `calendar.events.owned.readonly` | "See the events on Google calendars you own." | Yes | Narrower, but excludes calendars shared with you |
| `calendar.events.freebusy` | "See the availability on Google calendars you have access to." | Listed as allowed | **[unverified]** what `events.list` returns under it (likely no titles). Not worth it: Pom Day wants titles |
| `calendar.freebusy` | "View your availability in your calendars." | No (used by `freebusy.query`) | Returns busy intervals only, no titles |
| `calendar.calendarlist.readonly` | "See the list of Google calendars you're subscribed to." | No | Needed together with `events.readonly` if you want a calendar picker (`calendarList.list` accepts only `calendar`, `calendar.readonly`, `calendarlist`, `calendarlist.readonly`) (https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list) |

**Recommendation:** start with `calendar.events.readonly` and `calendarId=primary`. If a calendar picker is wanted, add `calendar.calendarlist.readonly` incrementally, only when the user opens the picker. Google advises choosing "the most narrowly focused scope possible". (https://developers.google.com/workspace/calendar/api/auth)

**Classification.**
- Google: "Examples of sensitive scopes include reading events stored in Google Calendar". (https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)
- Restricted scopes are the Gmail / Drive / Fit families, which need an independent security assessment (CASA). (https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- **[unverified]** a per-scope sensitivity label for each Calendar scope. Google says categories "are indicated automatically in the Google Cloud Console" (https://support.google.com/cloud/answer/9110914), so check there when adding scopes. I'd expect all event-reading scopes to be sensitive.

**What being "sensitive" means for Pom Day.**
- **Unverified apps:** users see a warning screen, and the app is "limited to 100 new users until it is verified". (https://support.google.com/cloud/answer/7454865)
- **The cap is permanent for the project:** "applies over the entire lifetime of the project, and it cannot be reset". (https://support.google.com/cloud/answer/13463817)
- **Testing status** (https://support.google.com/cloud/answer/15549945):
  - The app is limited to "up to 100 test users".
  - Testers see an unverified-app warning.
  - "Authorizations by a test user will expire seven days from the time of consent". Any refresh token "will also expire".
  - Refresh tokens issued to Testing apps expire in 7 days. (https://developers.google.com/identity/protocols/oauth2)
  - For the token client the 7-day rule mostly means a full re-consent once a week. That is a nuisance, not a blocker.
- **Staying unverified indefinitely** (https://support.google.com/cloud/answer/13464323):
  - Google lists exemptions: "Personal mode" ("restricted exclusively to the creator's Google Account, do not require verification"), "Limited Audience apps … (fewer than 100 users)" and "development/testing/staging" apps ("not subject to verification").
  - I found **no stated time limit on Testing status**, so it looks usable indefinitely for personal use. **[unverified]** that no limit exists.
  - "Personal mode" looks like the cleanest option for a single-user deployment. **[unverified]** where it is exposed in the console, since I only found it described on the exemptions and unverified-apps pages.
- **Sensitive-scope verification for a public launch** (https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification):
  - What to provide: a public home page and a privacy policy on the same domain, domain ownership verified in Search Console, a justification for each scope, and an unlisted YouTube demo video.
  - Timeline: "can take up to 10 days".
  - Cost and assessment: no Google fee is mentioned, and there is no security assessment. CASA applies to restricted scopes only, and even then "Google does not charge the developer any fees". (https://support.google.com/cloud/answer/13463817)
  - **A `*.vercel.app` domain likely can't be verified in Search Console as "your" domain, so a custom domain would be needed. [unverified]**

## 3. API calls

**`events.list` for a single day** (`GET https://www.googleapis.com/calendar/v3/calendars/{calendarId}/events`) (https://developers.google.com/workspace/calendar/api/v3/reference/events/list):
- `timeMin`: "Lower bound (exclusive) for an event's end time". `timeMax`: "Upper bound (exclusive) for an event's start time". Both "Must be an RFC3339 timestamp with mandatory time zone offset". Send local midnight to the next local midnight with the offset, e.g. `2026-11-28T00:00:00-08:00` to `2026-11-29T00:00:00-08:00`. This returns every event that overlaps the day, including ones crossing midnight.
- `singleEvents=true` expands recurring events into instances "but not the underlying recurring events themselves". `orderBy=startTime` "is only available when querying single events".
- `timeZone`: "Time zone used in the response … default is the time zone of the calendar". Pass the browser's `Intl.DateTimeFormat().resolvedOptions().timeZone`.
- `showDeleted` defaults to false. Even so, cancelled *instances* of recurring events can still appear when `singleEvents` is false. With `singleEvents=true` and `showDeleted=false` you should get no cancelled items, but still filter on `status !== 'cancelled'` defensively.
- `eventTypes` (repeatable): `birthday`, `default`, `focusTime`, `fromGmail`, `outOfOffice`, `workingLocation`. "If unset, returns all event types." To drop working-location and birthday entries server-side, pass `eventTypes=default&eventTypes=focusTime&eventTypes=outOfOffice&eventTypes=fromGmail`.
- Paging: `maxResults` defaults to 250 and can be at most 2500. Follow `nextPageToken`. One day will almost never page, but loop anyway.
- `calendarId=primary` selects the user's primary calendar. `syncToken`/`nextSyncToken` exist for incremental sync but are not needed for day-at-a-time import.

**Event fields that matter** (https://developers.google.com/workspace/calendar/api/v3/reference/events):
- `start.date` (yyyy-mm-dd) means all-day. `start.dateTime` is a timed event. `end` is "exclusive".
- `status`: `confirmed`, `tentative` or `cancelled`. "Deleted events are only guaranteed to have the `id` field populated."
- `transparency`: `opaque` (the default) blocks time; `transparent` "does not block time on the calendar".
- `attendees[].self`: "Whether this entry represents the calendar on which this copy of the event appears". `responseStatus` is one of `needsAction`, `declined`, `tentative`, `accepted`.
- `eventType`: values as above.
- `recurringEventId` plus `originalStartTime`: the latter "uniquely identifies the instance within the recurring event series".
- `iCalUID`: the RFC 5545 UID, shared across calendaring systems. It is not equal to `id`.
- `summary` may be absent (see "Proposed mapping").

**`calendarList.list`**: `maxResults` defaults to 100 (max 250). It has `minAccessRole` (`freeBusyReader`/`reader`/`writer`/`owner`/…), `showHidden` and `showDeleted`. (https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list) Use `minAccessRole=reader` so the picker hides free/busy-only calendars.

**CORS / browser calls.**
- The official Calendar JS quickstart calls the API from the browser, using `gapi` plus GIS, a Web-application OAuth client with "Authorized JavaScript origins", and an API key. (https://developers.google.com/workspace/calendar/api/quickstart/js)
- `www.googleapis.com/calendar/v3` answers CORS preflights with the request's origin and allows the `Authorization` header **[probed 2026-11-28]**, so plain `fetch` with `Authorization: Bearer <token>` works. That avoids loading `gapi`.
- **[unverified]** that the API key is unnecessary when an OAuth bearer token is present. It is standard Google API behavior, but I did not find it stated on a Calendar page.

**Quotas** (https://developers.google.com/workspace/calendar/api/guides/quota):
- Limits: 10,000 requests/min per project and 600/min per user per project.
- Errors: exceeding them returns `403 usageLimits` or `429`. Use truncated exponential backoff.
- Cost: the Standard tier is free. (A billed "Scaled Tier" has charges beginning 2027-04-01. Pom Day won't need it.)
- At a few calls per import, quota is a non-issue.

## 4. Alternatives without OAuth

**Secret iCal address.**
- Where to find it: Settings, then your calendar, then **Integrate calendar**, then "Secret address in iCal format".
- Google warns "Do not share the secret address with others". It can be **Reset** if exposed.
- Workspace admins may disable it. (https://support.google.com/calendar/answer/37648)
- **No CORS.** Fetching a Google `…/ical/…/basic.ics` URL with an `Origin` header returns `200 text/calendar` with **no `Access-Control-Allow-Origin`**, and the OPTIONS preflight returns none either **[probed 2026-11-28, public holiday calendar]**. A browser can't read it, so this approach needs a proxy.
- **Proxy implications:**
  - The secret URL is a bearer credential with no scope or expiry: anyone holding it can read the full calendar until it is reset.
  - A Vercel function (`api/ics.ts`, https://vercel.com/docs/functions) would see the secret on every request. Your own logs, Vercel request logs and any error reporting could capture it unless it is sent in a POST body and logging is scrubbed.
  - It is also an open-proxy / SSRF risk unless the target host is allowlisted to `calendar.google.com`.
  - The client would store the URL in `localStorage`, readable by any XSS.
  - It adds a backend to a no-backend app for a weaker security model than OAuth. **Not recommended.**
  - Freshness of Google's ICS feed: **[unverified]**, not stated on the help page.

**`.ics` file export / upload** (https://support.google.com/calendar/answer/37111):
- Export is available "on your computer" only ("You can't export from the Google Calendar app").
- Exporting all calendars downloads a **.zip** of `.ics` files. A single calendar's "Export calendar" downloads one `.ics`.
- It requires "Make changes and manage sharing" permission on the calendar.
- The upload itself is fully offline: a `<input type="file">` plus a parser, with zero network.
- **Complexity:** the export contains *master* recurring events, not expanded instances. Correct single-day expansion needs:
  - `RRULE` (RFC 5545 §3.8.5.3) and `EXDATE` (§3.8.5.1)
  - overridden instances via `RECURRENCE-ID` (§3.8.4.4)
  - `VTIMEZONE` (§3.6.5)
  - DATE vs DATE-TIME values

  (https://www.rfc-editor.org/rfc/rfc5545)

  Don't hand-roll this.
- **Parsing library candidates** (checked 2026-11-28):

  | Library | License | Latest | Activity | Notes |
  |---|---|---|---|---|
  | **ical.js** (Mozilla/Thunderbird lineage) https://github.com/kewisch/ical.js | MPL-2.0 | v2.2.1 (2025-08) | Commits through 2026-11 | Zero dependencies, ES module, built-in recurrence iterator. Timezones need `ical.timezones.js` if the file lacks `VTIMEZONE` (Google exports include them **[unverified]**). MPL-2.0 is file-level copyleft and fine to bundle unmodified |
  | **ts-ics** https://github.com/Neuvernetzung/ts-ics | MIT (npm) | 2.4.9 (2026-11) | Active | TypeScript-first, has `extendByRecurrenceRule`. Smaller community (≈80 stars). GitHub shows license "NOASSERTION", so confirm the LICENSE file |
  | **rrule** https://github.com/jkbrzt/rrule | BSD-3-Clause (npm) | npm 2.8.1 (2023-11) | Repo pushed 2026-11, but no release since 2023 | RRULE only, not a full ICS parser |

  Recommendation: **ical.js**.

## 5. Backend option (for comparison only)

A Vercel function (`api/*.ts`, https://vercel.com/docs/functions) enables:
- The GIS **code model**: the popup returns a code, the function exchanges it with the client secret, and you get a refresh token. (https://developers.google.com/identity/oauth2/web/guides/use-code-model)
- Silent access-token refresh with no re-consent, and background or multi-day sync via `syncToken`.
- Keeping the client secret off the client.

What it costs:
- A database or KV store for encrypted per-user refresh tokens. Google says to delete them on revocation, and caps them at "100 refresh tokens per Google Account per OAuth 2.0 client ID". (https://developers.google.com/identity/protocols/oauth2)
- A user/session concept and cookies, which Pom Day has none of today.
- CSRF protection (a custom `X-Requested-With` header in popup mode, per the code-model guide) and secret management.
- A heavier privacy policy, because you now *store* access to user calendars.
- It breaks the "no backend" architecture.

Verification rules are the same (sensitive scope), and Testing mode still expires consent after 7 days. Only worth it if background sync becomes a goal.

## 6. Proposed mapping: Google `Event` to `EventInput`

Write a pure adapter module (e.g. `src/integrations/googleCalendar.ts`) that maps payloads into existing types and never persists the raw payload, as `docs/architecture.md` requires. Per event:

| Condition | Action |
|---|---|
| `status === 'cancelled'` | Skip |
| `attendees` has `self && responseStatus === 'declined'` | Skip (setting: "include declined", default off) |
| `start.date` present (all-day) | Skip by default. Optional toggle; an all-day block would swallow the whole planner window, so if it's imported, clip it to the planner window or show it as a note |
| `transparency === 'transparent'` | Skip by default ("free" time doesn't block). Toggle |
| `eventType` `workingLocation` / `birthday` | Skip (filter server-side via `eventTypes`) |
| `eventType` `outOfOffice` | Import (it blocks time). Clip to the day |
| `eventType` `focusTime` | Import by default (it is blocked time). Toggle, since a user may prefer pomodoros to fill it |
| `responseStatus` `tentative` / `needsAction` | Import (conservative: keep the time protected) |
| missing `summary` | Title `"Busy"`. `replaceEvents` drops empty titles |

**Times.**
- Convert with `new Date(ev.start.dateTime)`, then clip to `[localDayStart, localDayEnd)` so events crossing midnight stay inside the day bucket. Emit one canonical string format.
- The codebase currently mixes local-naive strings (`${dateIso}T${hh:mm}:00` in `useTimelineActions.ts` and `dayStore.ts`) with UTC `toISOString()` (`planner.ts`, the `dayStore.ts` recurring path).
- `eventKey()` dedupes on the *raw string*, so the same instant in two formats won't dedupe. Pick one format for imported events (whichever manual events use) and normalise to it.
- Requesting with `timeZone=<browser tz>` makes `dateTime` offsets match local wall time.
- **[unverified]** what happens to a user who changes time zone between imports. It is probably acceptable to ignore.

**Idempotent re-import** (needed for both OAuth and ICS):
- Today `replaceEvents` assigns new `id`s (`newId()`), has no external id, replaces *all* fixed events (manual ones too) and nulls `sourceEventId` on timeline blocks linked to replaced events. A naive re-import would delete manual events and break timeline links.
- Proposal:
  - Extend `FixedEvent` with optional `source?: 'manual' | 'google' | 'ics'` (absent means manual) and `externalId?: string`.
  - For Google, `externalId = ${calendarId}:${recurringEventId ?? id}:${originalStartTime?.dateTime ?? originalStartTime?.date ?? ''}`. Google documents that `originalStartTime` uniquely identifies an instance within a series. With `singleEvents=true` the instance `id` itself is probably unique too **[unverified]**.
  - For ICS, `externalId = UID + RECURRENCE-ID/occurrence start`. Google's `iCalUID` corresponds to the ICS `UID`, but Google's `id` does not, so OAuth- and ICS-imported events won't match each other.
  - Add a new `dayStore.mergeExternalEvents(dateIso, source, inputs)`:
    - keep all events whose `source` differs;
    - for each input, reuse the existing `FixedEvent.id` when `externalId` matches, so timeline `sourceEventId` links survive;
    - insert new events;
    - delete events of that `source` that are no longer returned;
    - null `sourceEventId` only for the deleted ones.
  - Leave `replaceEvents` as the manual-edit path.
- Optional: mark imported events read-only in the UI, or let a local edit flip `source` to `manual` so the next import doesn't overwrite it.

**Token handling:** keep the access token in memory only, not in `localStorage`. Persist at most a `connected: true` flag and the chosen calendar IDs.

## Open questions for you

1. Is this personal (just you, or a handful of people) or meant for public users? That decides Personal or Testing mode (no verification, weekly re-consent in Testing) versus a sensitive-scope verification with a custom domain and privacy policy.
2. Are you OK amending the PRD to allow an *optional* network feature, or should v1 stay strictly offline (ICS upload only)?
3. Primary calendar only, or a calendar picker? A picker adds the `calendarlist.readonly` scope.
4. Defaults for declined, tentative, transparent, focus-time and all-day events. Are the skip/import defaults above right?
5. Should imported events be editable in Pom Day, and if so, does an edit detach them from future re-imports?
6. One-click "Import today" only, or auto-import on opening a day? Auto-import implies a popup on load, which blockers will stop, so it argues for the backend option.

## 7. Google Calendar .ics export (for the file-upload route)

Format observations come from three public Google feeds (US holidays, the Python Events and Python User Group calendars) fetched from `calendar.google.com/calendar/ical/<id>/public/basic.ics` **[probed 2026-11-28]**. A public feed and a settings export are presumably produced by the same serializer, but that is **[unverified]**. The feeds share `PRODID:-//Google Inc//Google Calendar 70.9054//EN` and use CRLF line endings.

### 7.1 How a user exports

From [Export events from your Google Calendar](https://support.google.com/calendar/answer/37111?hl=en):
- **All calendars:** Settings (gear, top right) > **Import & export** > under "Export" click **Export**. "A .zip file downloads to your computer."
- **One calendar:** under "My calendars", point to the calendar > More > **Settings and sharing** > under "Calendar settings" click **Export calendar**. "An .ics file downloads."
- **Desktop only:** "You can't export from the Google Calendar app. You can only export on a computer."
- You need "Make changes and manage sharing" permission on the calendar, so view-only shared calendars can't be exported. Workspace admins "may restrict export settings."
- **Zip contents:** the import page says that inside the zip "You'll find .ics files for each of your calendars" ([Import events](https://support.google.com/calendar/answer/37118?hl=en)). So it holds one `.ics` per calendar.
- **File names** of the zip and its entries: the docs don't say **[unverified]**.
- **History:** the export page doesn't say whether past events are included. The Takeout page says you "can download data that hasn't been deleted", with no date window ([Export your data](https://support.google.com/calendar/answer/10041132?hl=en)).
  - The public feeds carried the full history: Python Events covered 2012–2027, and the holidays feed 2021–2031 **[probed]**.
  - Assume the export is all-time **[unverified]**. Sizes ran about 400–500 bytes per VEVENT (391 KB for 792 events), so a busy multi-year work calendar can be several MB. Parse the whole file, then filter to the target day.

### 7.2 What an exported event contains

Takeout lists "start and end time, frequency related data for recurring events, invitees and their response statuses, title, description, and location, creation and last modification time" ([10041132](https://support.google.com/calendar/answer/10041132?hl=en)).

What the feeds actually contain **[probed]**:
- **Calendar header:** `VERSION`, `CALSCALE:GREGORIAN`, `METHOD:PUBLISH`, `X-WR-CALNAME`, `X-WR-TIMEZONE`, `X-WR-CALDESC`.
  - There is no RFC 7986 `NAME`, `COLOR` or `CONFERENCE` ([RFC 7986 §5](https://www.rfc-editor.org/rfc/rfc7986#section-5)).
  - There is no calendar-ID property.
- **Per event, always present:** `DTSTART`, `DTEND`, `DTSTAMP`, `UID` (`…@google.com`), `CREATED`, `LAST-MODIFIED`, `SEQUENCE`, `STATUS`, `SUMMARY`, `TRANSP` (both `OPAQUE` and `TRANSPARENT` seen). Usually present: `DESCRIPTION`, `LOCATION`.
  - Optional: `RRULE`, `EXDATE;TZID=…`, `RECURRENCE-ID;TZID=…`, `ORGANIZER;CN=…`, `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=…;CN=…;X-NUM-GUESTS=0`, `VALARM`, `CLASS`, `ATTACH`.
- **Google X- properties:** only `X-GOOGLE-CONFERENCE` (a Meet/Hangouts URL) and the `X-NUM-GUESTS` parameter.
  - Other X- properties are pass-through from the client that created the event: `X-MOZ-*`, `X-APPLE-*`, `X-WR-ALARMUID`.
  - No `X-GOOGLE-EVENT-TYPE` or similar was seen.
- **DTSTART comes in three forms:**
  - UTC (`DTSTART:20170729T210000Z`): 485 events;
  - `DTSTART;TZID=Europe/Berlin:…`: 65;
  - `DTSTART;VALUE=DATE:…` (all-day, `DTEND` exclusive): 242, all counts from the 792-event User Group feed.
  - A single file mixes all three.
- **VTIMEZONE:** yes. There is one VTIMEZONE (with `X-LIC-LOCATION`) for every TZID used, and coverage was complete in the sample. RFC 5545 requires one "for each unique TZID parameter value" ([§3.6.5](https://www.rfc-editor.org/rfc/rfc5545#section-3.6.5)). A file with only UTC or all-day events has none (the holidays feed).
- **Recurring-series exceptions:** a separate VEVENT with the same `UID` plus `RECURRENCE-ID` (the original start, in the series TZID) carries the moved or edited instance. This is standard RFC 5545 behaviour ([§3.8.4.4](https://www.rfc-editor.org/rfc/rfc5545#section-3.8.4.4)).
  - In the sample the exception appeared *before* its master in the file, so the parser must not depend on order.
  - Deleted instances appeared as `EXDATE` on the master.
  - No `STATUS:CANCELLED` exception VEVENTs were seen. Handle them anyway, since RFC 5545 allows them ([§3.8.1.11](https://www.rfc-editor.org/rfc/rfc5545#section-3.8.1.11)).

### 7.3 Identifying the user's own response

- The feeds list the calendar itself as an ATTENDEE: `CN=<calendar name>` with `mailto:<calendar id>` and a `PARTSTAT` **[probed]**.
- Google documents that each calendar ID "is an email address" and that the primary calendar's ID "usually matches the user's primary email address" ([Calendars & events](https://developers.google.com/workspace/calendar/api/concepts/events-calendars)).
- The file doesn't carry the calendar ID, though, and the docs don't say whether `X-WR-CALNAME` of a primary calendar equals the owner's email **[unverified]**.
- **Reliable approach:** ask the user for their email once, stored in localStorage, or derive it from the zip entry name if that turns out to be `<email>.ics` **[unverified]**. Then match it case-insensitively against the `ATTENDEE` mailto. Skip the event when `PARTSTAT=DECLINED` ([RFC 5545 §3.2.12](https://www.rfc-editor.org/rfc/rfc5545#section-3.2.12)).
- **Whether declined events appear in the export at all:** the docs don't say **[unverified]**. Takeout says "invitees and their response statuses" are included, which implies non-accepted invites can be present.

### 7.4 Google-specific event types

- The API docs say focus time, out of office and working location "are only available on primary calendars, and to some Google Calendar users". Birthdays are "special all-day events with an annual recurrence" ([Event types](https://developers.google.com/workspace/calendar/api/guides/event-types)).
- No Google Help page says whether any of these types are included in an `.ics` export, or how they are marked. The export page, the [focus time](https://support.google.com/calendar/answer/11190973?hl=en) page and the [working hours & location](https://support.google.com/calendar/answer/7638168?hl=en) page are all silent.
- The public feeds had none of these types, so there is nothing to observe. **[unverified]**: whether they appear, and whether any X- property distinguishes them.
- Verifying needs a real export from a Workspace account. Until then, treat them as ordinary VEVENTs. `TRANSP:TRANSPARENT` and all-day `VALUE=DATE` are the only generic signals.

### 7.5 Parsing in the browser

**ical.js** ([repo](https://github.com/kewisch/ical.js)):
- **Version, licence, maintenance:** v2.2.1 (2025-08-08), MPL-2.0, ES module plus bundled TypeScript types. Actively maintained, with its last commit in 2026-11 (checked via `gh api`).
- **Size:** `dist/ical.min.js` is 77.7 KB minified, about 22.8 KB gzipped (measured from the npm tarball).
- **Expansion:**
  - `new ICAL.Event(vevent).iterator()` returns an `ICAL.RecurExpansion` that applies `RRULE`/`RDATE` and skips `EXDATE`.
  - `event.getOccurrenceDetails(time)` swaps in the related `RECURRENCE-ID` exception, including `RANGE=THISANDFUTURE`. Source: `dist/ical.js`, `Event` and `RecurExpansion`.
- **Pitfall** (from reading the source, not executed): if neither `exceptions` nor `strictExceptions` is passed, the `Event` constructor relates *every* `RECURRENCE-ID` VEVENT in the parent VCALENDAR, keyed by recurrence-id time string, whatever its UID.
  - In a multi-event Google file, one series can pick up another series' exception at the same timestamp.
  - `strictExceptions: true` throws instead.
  - **Fix:** group VEVENTs by `UID` yourself and pass `new ICAL.Event(master, { exceptions })`.
  - The iterator doesn't check an exception's `STATUS`, so filter `CANCELLED` yourself.
- **Time zones:** in v2 the time zone needs no registration. A `TZID` is resolved from the file's own VTIMEZONE through `Component#getTimeZoneByID` on the root VCALENDAR. It falls back to `ICAL.TimezoneService.get(tzid)` and then to floating local time if neither exists.
  - Google files include the VTIMEZONEs (7.2), so no `ical.timezones.js` is needed. The README says stock ical.js "does not register any timezones" ([README](https://github.com/kewisch/ical.js#timezones)).
  - Convert with `time.toJSDate()` or `convertToZone`.

**Unzipping the "export all" file** ([fflate](https://github.com/101arrowz/fflate), [JSZip](https://github.com/Stuk/jszip)):

| Library | Version | Licence | Size (measured) | Notes |
|---|---|---|---|---|
| fflate | 0.8.3 (2026-05) | MIT | UMD full build 33 KB / 12.6 KB gz | README: "8kB package", ZIP "for an extra 3 kB", tree-shakeable; `unzipSync(u8, { filter })` lets you skip non-`.ics` entries |
| JSZip | 3.10.2 (2026-09) | MIT or GPL-3.0 | `jszip.min.js` 97.8 KB / 28.4 KB gz | Promise API, larger |

fflate is the smallest maintained option. The tree-shaken `unzipSync` size quoted above is the README's figure, not measured. Accept both `.ics` and `.zip` in the file input, and decode entries with `strFromU8`.

### 7a. Checked against a real personal export (2026-11-29)

One real "Export all" zip from a personal Gmail account (not Workspace) settled several of the unverified items above. No event content or statistics are recorded here.

- **Zip layout:** the zip is named `<owner email>.ical.zip`. Each entry is named `<calendar name>_<calendar id>.ics`, so the calendar id comes from the entry filename. For the primary calendar that id is the owner's email. An empty calendar still exports a VCALENDAR with no VEVENTs.
- **Calendar header:** `X-WR-CALNAME` is the calendar's display name (the owner's name), **not** the email.
- **Full history:** yes, the export covers it. Events go back years and forward past the export date. File size was well under 1 MB.
- **Self attendee:** every event with attendees includes an ATTENDEE whose `mailto:` is the calendar id. Its `CN` is sometimes the display name and sometimes the email, so match on `mailto`, not `CN`.
- **Declined events are exported:** the owner's attendee line carries `PARTSTAT=DECLINED`.
- **Free/busy marking:** `TRANSP:TRANSPARENT` ("free") is common on **accepted** meetings. Skipping free events would drop real meetings.
- **Cancelled events:** every event had `STATUS:CONFIRMED`, so there were no cancelled VEVENTs or cancelled exceptions in this file.
- **DTSTART forms:** mostly UTC `Z`, some `TZID=` (each zone with its VTIMEZONE block), and some `VALUE=DATE` all-day events.
- **Recurrence:** RRULEs (with and without UNTIL), RECURRENCE-ID exceptions and EXDATEs all appear.
- **Google-only event types:** no Focus time, Out of office or Working location events, which is expected on a non-Workspace account. There were no X- properties marking an event type. Outlook-originated invites carry many `X-MICROSOFT-*` properties; ignore them.
