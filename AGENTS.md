# Pom Day — agent notes

Browser-only Pomodoro day planner (React 19 + TypeScript + Vite, `localStorage`-backed). See `README.md` and `PROJECT_OVERVIEW.md`.

Node comes from nvm (`.nvmrc`); in a fresh shell run `. ~/.nvm/nvm.sh && nvm use` before `npm` commands.

Checks: `npm run lint`, `npm run build`, `npm run test` (Vitest), `npm run test:e2e` (Playwright; first run needs `npx playwright install chromium`). CI requires all four on a PR. Browser-test rules are in `docs/test-plan.md`, layer 4.

## Working on an issue

Every code change has an issue. If there is none, create a short one before editing. Questions and research need none.

- **One issue, one session, one worktree, one PR.** Work in your own worktree, on a branch from an up-to-date `origin/main` named `<type>/<n>-<slug>`, such as `fix/12-timer-resets`. Title the session `#<n> <what it does>`. Put `Closes #<n>` in the PR body.
- **Other problems you find become new issues** labelled `needs-triage`, including every new `test.fixme`, with the test's exact title in the body.
- **Blocked on the owner?** Ask on the issue, label it `needs-info` in place of its other state label, and stop.
- **The owner merges**, and approves each push.
- The repo is public: issues and PRs hold no personal details, secrets or session links.

`/check-in` shows where all of this stands.

## Agent skills

### Issue tracker

Issues and tasks are tracked in GitHub Issues for `giantryansaul/pomodoro_daily_planner`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root (created lazily). See `docs/agents/domain.md`.
