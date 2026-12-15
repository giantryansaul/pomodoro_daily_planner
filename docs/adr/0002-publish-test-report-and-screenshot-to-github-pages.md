# 2. Publish the test report and README screenshot to GitHub Pages, not to `main`

Date: 2026-12-13
Status: accepted

## Context

We wanted three things from CI: a page a person can read listing every test that ran, a link to that page from each pull request, and a README screenshot that is never out of date. All three are generated files that change on almost every run.

The alternatives were to have CI commit the screenshot to `main`, or to keep reports only as downloadable artifacts. Design notes: [docs/superpowers/specs/2026-12-13-pr-checks-test-report-and-readme-screenshot-design.md](../superpowers/specs/2026-12-13-pr-checks-test-report-and-readme-screenshot-design.md).

## Decision

- CI publishes the report and the screenshots to a **`gh-pages` branch served by GitHub Pages**. `main` gets `/main/` and `/screenshots/`; each open pull request gets `/pr/<number>/`, removed when it closes.
- The README loads the screenshot from the Pages URL. **Nothing generated is committed to `main`.**
- `gh-pages` **keeps no history**: every publish rewrites it as a single commit (`scripts/publish-pages.sh`).
- The report page is built by our own small script (`scripts/build-test-report.mjs`) from Vitest's and Playwright's JSON output. Playwright's HTML report is published beside it for detail.

## Consequences

- No bot commits on `main`, and no extra Vercel production deploys. `gh-pages` carries a `vercel.json` that turns Vercel builds off for that branch.
- The README image can lag a change to `main` by about ten minutes (the CI run, the Pages build, and GitHub's image cache).
- Old reports cannot be recovered from `gh-pages`. Each run also attaches its report as an artifact, kept for 14 days.
- Two publishes can finish at once, so the publish script pushes only if the branch has not moved, and retries on top of the other publish if it has.
- Pull requests from forks cannot publish (their token is read-only); they get the artifact only.
- The site is served at `giantryansaul.github.io/pomodoro_daily_planner`. A custom domain set on the account's own Pages repository (`giantryansaul.github.io`) applies to every project site too: a stale one there sent every report link to a server that did not have the files, and had to be cleared (2026-12-14). Giving this site its own domain later means a `CNAME` file on `gh-pages`, which the publish script would have to write on every publish.
- Branch-published Pages sites have a soft limit of 10 builds an hour. A very busy hour of pushes could delay a report; it would not fail a check, because `report` is not a required check.
