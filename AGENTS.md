# Pom Day — agent notes

Browser-only Pomodoro day planner (React 19 + TypeScript + Vite, `localStorage`-backed). See `README.md` and `PROJECT_OVERVIEW.md`.

Node comes from nvm (`.nvmrc`); in a fresh shell run `. ~/.nvm/nvm.sh && nvm use` before `npm` commands.

Checks: `npm run lint`, `npm run build`, `npm run test` (Vitest), `npm run test:e2e` (Playwright; first run needs `npx playwright install chromium`). CI requires all four on a PR. Browser-test rules are in `docs/test-plan.md`, layer 4.

## Agent skills

### Issue tracker

Issues and tasks are tracked in GitHub Issues for `giantryansaul/pomodoro_daily_planner`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root (created lazily). See `docs/agents/domain.md`.
