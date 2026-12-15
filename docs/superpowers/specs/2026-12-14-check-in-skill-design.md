# Check-in skill and issue conventions: design

Status: approved by the owner on 2026-12-14. Tracked in issue 16.

## Why

Work on Pom Day happens in many Claude sessions at once, and it is hard to see
which sessions are still open and what is still outstanding. GitHub shows only
part of it. On 2026-12-14, nine sessions were open here against one issue and
one PR. One finished commit had no PR, two fixes had been made twice, and the
known bugs existed only as skipped browser tests.

Pom Day is the pilot. If this works, the same skill should move to other repos.

## Goals

- One command answers: what needs me, what is running, what can start, what is
  stranded, and what can be closed.
- Every code change can be traced from issue to session to PR.
- The owner decides what starts.

## Non-goals

- No scheduled or automatic starting of agents. The owner chose to start work
  themselves for now.
- No GitHub Project board or separate dashboard.
- No merging by agents.

It has failed if the owner has to update it by hand, or if it archives, deletes
or starts something without being asked.

## Approaches considered

| Approach | Trade-off |
|---|---|
| Conventions only | Nothing to build, but nothing catches work that slips |
| **Conventions and a check-in skill the owner runs (chosen)** | A small skill to maintain; only as current as its last run |
| The same, plus a runner that starts agents on ready issues | Least effort per issue, but adds to the owner's review queue. Can be added later on the same labels |

## Part 1: conventions, in `AGENTS.md`

1. **Every code change has an issue.** If there isn't one, the agent creates a
   short one before editing. Questions and research need none.
2. **One issue, one session, one worktree, one PR.**
   - Session title: `#12 Timer resets on edits`
   - Branch: `fix/12-timer-resets`, created from an up-to-date `main`
   - PR body: includes `Closes #12`
3. **Problems found along the way become `needs-triage` issues**, not extra
   changes in the current PR. This includes every new `test.fixme`.
4. **A blocked agent asks on the issue**, labels it `needs-info`, and stops.

Approving this design gives agents standing permission to create and label
issues in this repo. Pushing still needs the owner's go-ahead each time, as
the commit rules say. The repo is public, so issues hold no personal details,
secrets or session links.

## Part 2: the `/check-in` skill, in `.claude/skills/check-in/`

It gathers facts from two places:

- **A read-only script** for git and GitHub: issues and labels, PRs and their
  checks, worktrees, uncommitted changes, branches with commits not on `main`,
  stashes, and `test.fixme` tests.
- **The desktop app's session tools:** this repo's sessions, their state and
  their PR. Where those tools are missing, such as in a terminal, the report
  says sessions were not checked.

It matches sessions to issues by the number in the title, then by PR, then by
branch. The report puts each item in one group and leaves out empty groups:

```text
Needs you    PR 21 ready to merge · issue 18 has a question for you
Running      #19 Rename doesn't reach the task list
Ready        #20 Timer doesn't move on when time runs out
Stranded     fix/17-event-times: 2 commits, no PR
Can close    3 sessions whose PRs merged · 2 worktrees
```

Rules for the report:

- "Needs you" comes first, oldest first.
- "Stranded" means unmerged commits with no open PR, or uncommitted changes
  with no running session. Work whose change is already on `main` another way
  goes under "Can close", with the evidence.
- Every item links to its issue, PR or session.

It then offers next steps and acts only on the ones the owner picks:

- **Start an issue:** offers a one-click task in its own worktree, with a
  prompt that names the issue and these conventions.
- **File an issue** for stranded work or an untracked known bug.
- **Archive a session or remove a worktree.** It never removes a worktree with
  uncommitted changes, or a stash, without showing its contents first.

Triage, splitting and building stay with the existing Matt Pocock skills
(`/triage`, `/to-tickets`, `/implement`).

## First use

Run it once on the current backlog. Expected: three known bugs to file, two
superseded UTC-fix worktrees, sessions whose PRs have merged, five old stashes,
and the unmerged `flat-design` and `nord-design` branches.

## Left to the builder

- The script's language and output format.
- How to tell that a branch's change already reached `main` another way.
- Exact wording of the skill and of the task prompt.

## How we'll know it works

- The script has tests against a temporary git repo with canned GitHub data,
  covering each group above.
- The first run finds everything listed under "First use", or explains why an
  item is gone.
