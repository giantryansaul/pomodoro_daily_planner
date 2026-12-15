# Check-in Skill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/check-in` skill that shows what needs the owner, what is running, what can start, what is stranded and what can be closed, plus the conventions that make it traceable.

**Architecture:** `facts.mjs` reads git and GitHub and changes nothing but remote-tracking refs (it fetches). `report.mjs` is pure: facts plus sessions in, grouped Markdown out. `check-in.mjs` joins them. Claude supplies the sessions, because only the desktop app's tools can list them, and judges whether "stranded" work was really redone elsewhere.

**Tech Stack:** Node 22 (no dependencies), git, `gh`, Vitest.

**Spec:** [docs/superpowers/specs/2026-12-14-check-in-skill-design.md](../specs/2026-12-14-check-in-skill-design.md)

## Global Constraints

- Branch `feat/16-check-in-skill`. Add paths by name. No push without the owner's go-ahead.
- Node from nvm: `. ~/.nvm/nvm.sh && nvm use`.
- Commits: Conventional Commits with a scope, no attribution lines.
- The script never writes to GitHub, the working tree, branches or stashes.
- Everything stays in `.claude/skills/check-in/`, so the folder can be copied to another repo.

## Review Focus

1. **GitHub cannot be reached:** the report says so. It never reads as "no issues". Task 1 and 2.
2. **A commit added after its PR merged** (the emoji icon case): stranded. Task 1 and 2.
3. **A commit cherry-picked to `main`:** counts as landed. Task 1.
4. **Several sessions share the main checkout:** an idle one is not blamed for, or hidden by, another's uncommitted files. Task 2.
5. **An item that fits no group:** it is still listed. Task 2.

## File Structure

| Path | Responsibility |
| --- | --- |
| `.claude/skills/check-in/facts.mjs` | Collects facts from git and `gh` |
| `.claude/skills/check-in/report.mjs` | Pure: groups facts and sessions, renders Markdown |
| `.claude/skills/check-in/check-in.mjs` | CLI |
| `.claude/skills/check-in/facts.test.ts`, `report.test.ts` | Tests |
| `.claude/skills/check-in/SKILL.md` | What Claude does with them |
| `vitest.config.ts` | Also runs `.claude/skills/**/*.test.ts` |
| `.gitignore` | Ignores `.claude/worktrees/` and `.claude/settings.local.json` |
| `AGENTS.md`, `docs/agents/issue-tracker.md` | Conventions |

---

### Task 1: Collect the facts

**Produces:** `collectFacts({ cwd, gh = runGh }) → Facts`, where `gh(args: string[]) → string` is replaced in tests.

```text
Facts = {
  base: "origin/main", errors: string[],
  issues:    [{ number, title, url, state, labels: string[], createdAt, blockedBy: number[], body }],
  prs:       [{ number, title, url, state, branch, headSha, draft, checks: "passing"|"failing"|"pending"|"none", conflicting, createdAt, closes: number[] }],
  branches:  [{ name, local, issue: number|null, unlanded, lastCommitAt }],
  worktrees: [{ path, branch: string|null, main, current, landed, changedFiles: string[] }],
  stashes:   [{ ref, message, date }],
  knownBugs: [{ title, file, line }],
}
```

- `unlanded` is the number of `+` lines from `git cherry <base> <branch>`. Branches with no common ancestor (such as `gh-pages`) are left out, and a remote branch is listed only when no local branch has its name.
- `knownBugs` are `test.fixme("…")` titles in `e2e` and `src` on the base.
- Each source that fails adds a line to `errors` and leaves its list empty.

- [x] **Step 1:** Write `facts.test.ts` against a temporary repo with a bare `origin`. Tests: counts an unlanded commit; a cherry-picked commit is landed; a commit on top of a merged branch is unlanded; leaves out a branch with unrelated history; lists a remote-only branch once; lists a worktree's uncommitted files; a detached worktree at a merged commit is landed; lists stashes; finds a `test.fixme` title; reads the issue number from `fix/12-timer`; maps checks and closing issues from canned `gh` JSON; a failing `gh` adds an error and still returns the git facts; the repo's status, branches and stashes are unchanged afterwards.
- [x] **Step 2:** Add the Vitest pattern, run, see it fail on the missing module.
- [x] **Step 3:** Implement `facts.mjs`.
- [x] **Step 4:** Run, see it pass. Commit `feat(ops): collect git and GitHub facts for check-in`.

### Task 2: Group and render

**Consumes:** `Facts`. **Produces:** `groupWork(facts, sessions) → { needsYou, running, ready, blocked, stranded, canClose }` (arrays of `{ text, at }`), `renderReport(facts, sessions) → string`.

`Session = { id, title, state, cwd, branch?, pr?, lastActivityAt }`; `sessions` is `null` when they could not be listed. `active` means state `working`. A session matches an issue by `#N` at the start of its title, then its PR, then its branch.

| Item | Group |
| --- | --- |
| Open PR, checks passing or none, no conflict | Needs you: ready to merge |
| Open PR, checks pending, or an active session on it | Running |
| Open PR, failing or conflicting, no active session | Needs you |
| Draft PR, no active session | Stranded |
| Issue `needs-info`, `ready-for-human` | Needs you |
| Issues `needs-triage` or with no state label | Needs you, as one line |
| Issue with an active session | Running |
| Issue `ready-for-agent`: open blockers / none | Blocked / Ready |
| Session `needs_input`, `failed` or `unread` | Needs you |
| Session `working` | Running, once, with its issue |
| Session idle: PR merged or closed, issue closed, or no link | Can close, with the reason |
| Branch with unlanded commits, no open PR, no active session | Stranded |
| Local branch with none | Can close, as one line |
| Worktree with changed files, no active session in it | Stranded |
| Clean, landed worktree, not main or current, no active session | Can close |
| Stashes | Stranded, as one line |
| Known bug whose title is in no open issue | Stranded |

- [x] **Step 1:** Write `report.test.ts`: one test per table row, the matching order, Review Focus 1, 2, 4 and 5, oldest first in Needs you, and empty groups left out.
- [x] **Step 2:** Run, see it fail. Implement `report.mjs`. Run, see it pass.
- [x] **Step 3:** Write `check-in.mjs`: `node check-in.mjs [--sessions <file|->] [--json]`. Run it in this repo.
- [x] **Step 4:** Commit `feat(ops): group outstanding work into a check-in report`.

### Task 3: The skill

- [x] **Step 1:** Write `SKILL.md`: gather sessions, run the script, check each stranded item against `main`, show the report, offer next steps, act only on picks.
- [x] **Step 2:** Add the two `.gitignore` lines. Commit `feat(ops): add the check-in skill`.

### Task 4: Conventions

- [x] **Step 1:** Add the four conventions to `AGENTS.md`, and the branch and title format to `docs/agents/issue-tracker.md` only where needed.
- [x] **Step 2:** Commit `docs(ops): require one issue, session, worktree and PR per change`.

### Task 5: Verify

- [x] **Step 1:** `npm run lint`, `npm run build`, `npm run test` pass.
- [x] **Step 2:** One fresh reviewer reads the whole branch. Fix what holds up.
- [x] **Step 3:** Run the check-in on the real backlog and compare it with the spec's "First use".

## Changed after review

The review found cases where the plan's table would have offered live or unmerged work for closing. The tests in `report.test.ts` and `facts.test.ts` are the current rules. The main changes:

- Only a session known to be `idle` releases its worktree and branch. Before, only `working` held them.
- A merged PR counts only if it merged into the base branch, and a fork's PR never matches a branch here.
- A branch's commits here and on GitHub are counted together, and unpushed commits are named beside the PR.
- Facts carry `unchecked`, so a source that failed never reads as "none".
- One test runs every combination of PR, issue, branch, worktree and session state, and checks that nothing is dropped or wrongly closable.
