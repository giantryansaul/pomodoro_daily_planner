# Pom Day

**[pomday.com](https://pomday.com)** · a morning planner that turns your tasks and meetings into a day of Pomodoro sessions, with a live timer to run it. It lives entirely in your browser: no account, no backend, no network calls.

[![CI](https://github.com/giantryansaul/pomodoro_daily_planner/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/giantryansaul/pomodoro_daily_planner/actions/workflows/ci.yml)
[![Test report](https://img.shields.io/badge/test%20report-view-2f56c9)](https://giantryansaul.github.io/pomodoro_daily_planner/)

<a href="https://pomday.com">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://giantryansaul.github.io/pomodoro_daily_planner/screenshots/pomday-dark.png">
    <img alt="Pom Day: a day calendar of Pomodoro sessions and meetings beside a running timer and today's task list" src="https://giantryansaul.github.io/pomodoro_daily_planner/screenshots/pomday-light.png">
  </picture>
</a>

<sub>This screenshot is generated from the app by CI every time `main` changes. See [Testing and CI](#testing-and-ci).</sub>

Pick a few tasks, mark recurring items, drop in fixed events or import your calendar, place each task's pomodoros on the calendar by hand, and run the day with a live timer that moves from pomodoro to break by itself and notifies you each time one runs out. Everything is stored in your browser's `localStorage`.

## Stack

- React 19 + TypeScript + Vite
- ESLint + typescript-eslint
- Vitest for unit tests
- Playwright for browser tests and the README screenshot
- GitHub Actions for CI, GitHub Pages for the test report

## Getting started

```bash
npm install
npm run dev
```

Open the URL Vite prints (default `http://localhost:5173`). On first load the app seeds 4 default recurring templates (Inbox zero, Read technical post, Exercise, Lunch) and default day boundaries of `07:00`–`19:00`.

## Scripts

- `npm run dev` — Vite dev server with HMR.
- `npm run build` — type-check (app, config and browser tests) and produce a static `dist/` bundle.
- `npm run preview` — preview the production build.
- `npm run lint` — ESLint.
- `npm run test` — Vitest unit tests.
- `npm run test:e2e` — Playwright browser tests against a fresh production build.
- `npm run test:e2e:ui` — the same, in Playwright's interactive runner.
- `npm run screenshot` — regenerate the README screenshots into `test-results/screenshots/`.
- `npm run test:report` — run everything and build the test report at `test-report/index.html`.

## Testing and CI

Every pull request and every change to `main` runs four checks in GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): `lint`, `build`, `unit` (Vitest) and `e2e` (Playwright, Chromium). A pull request cannot merge until all four pass.

A fifth job, `report`, turns the results into one static page listing every test that ran, and publishes it to GitHub Pages:

- **Latest `main`:** <https://giantryansaul.github.io/pomodoro_daily_planner/>
- **Pull requests:** each one gets a comment linking to its own report, updated on every push. The report is taken down when the pull request closes.
- Every run also attaches the report as a `test-report` artifact.

The page links to Playwright's own report for step-by-step detail on any browser test. Tests shown as "skipped · known issue" are parked with `test.fixme`: they describe behaviour the app should have and does not yet.

The browser tests live in [`e2e/`](e2e/). They run against the production build with the clock held at a fixed moment (Monday 15 June 2026, 9:00 AM Pacific), so dates, the timer and "today" behave the same on every machine. First time on a new machine:

```bash
npx playwright install chromium
```

The screenshot at the top of this page is not hand-made. [`e2e/readme-screenshot.spec.ts`](e2e/readme-screenshot.spec.ts) builds a demo day through the real UI and photographs it in light and dark; the run on `main` publishes both images to Pages, which is where this README loads them from. Nothing generated is committed to `main`. GitHub caches README images, so a new screenshot can take about ten minutes to appear. See [ADR 0002](docs/adr/0002-publish-test-report-and-screenshot-to-github-pages.md).

## Deploying

Hosted on Vercel (Hobby plan, free, so no ads; see [ADR 0001](docs/adr/0001-host-on-vercel-hobby-without-ads.md)). Vercel builds from GitHub: every push to `main` deploys to production, and every other branch gets a preview URL. Vercel detects Vite automatically (`npm run build`, output `dist/`). Node is pinned to 22 via `engines` in `package.json`.

One-time setup:

1. In the Vercel dashboard: **Add New… → Project**, import `giantryansaul/pomodoro_daily_planner`, keep the detected Vite settings, deploy.
2. Custom domain: **Project → Settings → Domains → Add**, then create the DNS records Vercel shows at your registrar (or buy the domain through Vercel, which sets DNS for you).

## Where the data lives

All state is in `window.localStorage` under these keys:

- `pomDay.schemaVersion`
- `pomDay.dayBoundaryDefaults`
- `pomDay.recurringTemplates`
- `pomDay.day.<YYYY-MM-DD>` (one bundle per day: tasks, fixed events, recurring instances, timeline, timer session)

Clearing browser storage resets the app to first-run defaults.

## Project docs

- [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md) — product scope and rules
- [docs/product-requirements.md](docs/product-requirements.md) — v1 behavior and acceptance
- [docs/architecture.md](docs/architecture.md) — storage layout and module boundaries
- [docs/planner-engine.md](docs/planner-engine.md) — placement rule
- [docs/milestones.md](docs/milestones.md) — delivery history
- [docs/test-plan.md](docs/test-plan.md) — testing strategy
