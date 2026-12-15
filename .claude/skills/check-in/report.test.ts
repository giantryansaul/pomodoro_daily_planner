import { describe, expect, it } from "vitest";
import { groupWork, renderReport } from "./report.mjs";

type Item = Record<string, unknown>;
type Groups = Record<"needsYou" | "running" | "ready" | "blocked" | "stranded" | "canClose", { text: string }[]>;

const MAIN = "/repo";
const TREE = "/repo/.claude/worktrees/timer";

const facts = (overrides: Item = {}): Item => ({
  base: "origin/main",
  errors: [],
  unchecked: [],
  issues: [],
  prs: [],
  branches: [],
  worktrees: [worktree({ path: MAIN, branch: "main", main: true, current: true })],
  stashes: [],
  knownBugs: [],
  ...overrides,
});

function issue(overrides: Item = {}): Item {
  const number = overrides.number ?? 12;
  return { number, title: "Timer resets", url: `https://x/issues/${number}`, state: "OPEN", labels: ["ready-for-agent"], createdAt: "2026-12-01", blockedBy: [], body: "", ...overrides };
}
function pr(overrides: Item = {}): Item {
  const number = overrides.number ?? 20;
  return { number, title: "fix: timer", url: `https://x/pull/${number}`, state: "OPEN", branch: "fix/12-timer", headSha: "abc", draft: false, checks: "passing", conflicting: false, mergeChecked: true, createdAt: "2026-12-02", closes: [12], ...overrides };
}
function branch(overrides: Item = {}): Item {
  return { name: "fix/12-timer", local: true, issue: 12, unlanded: 1, unpushed: 0, lastCommitAt: "2026-12-03", ...overrides };
}
function worktree(overrides: Item = {}): Item {
  return { path: TREE, branch: "fix/12-timer", main: false, current: false, landed: true, changedFiles: [], ...overrides };
}
function session(overrides: Item = {}): Item {
  return { id: "local_1", title: "Timer work", state: "idle", cwd: MAIN, lastActivityAt: "2026-12-04T10:00:00Z", ...overrides };
}

function texts(work: Item, sessions: Item[] | null = []): Record<keyof Groups, string[]> {
  const groups = groupWork(work, sessions) as Groups;
  return Object.fromEntries(Object.entries(groups).map(([name, items]) => [name, items.map((i) => i.text)])) as Record<keyof Groups, string[]>;
}
const total = (groups: Record<string, string[]>): number => Object.values(groups).flat().length;

describe("pull requests", () => {
  it("needs you when it is ready to merge", () => {
    expect(texts(facts({ prs: [pr()] })).needsYou).toEqual(["[PR 20: fix: timer](https://x/pull/20) is ready to merge"]);
    expect(texts(facts({ prs: [pr({ checks: "none" })] })).needsYou[0]).toContain("ready to merge (it has no checks)");
  });

  it("is running while checks run or a session works on it", () => {
    expect(texts(facts({ prs: [pr({ checks: "pending" })] })).running[0]).toContain("checks are running");
    const worked = texts(facts({ prs: [pr({ checks: "failing" })] }), [session({ state: "working", pr: 20 })]);
    expect(worked.needsYou).toEqual([]);
    expect(worked.running).toHaveLength(1);
    expect(worked.running[0]).toContain("PR 20");
  });

  it("needs you when it fails or conflicts and nobody is on it", () => {
    expect(texts(facts({ prs: [pr({ checks: "failing" })] })).needsYou[0]).toContain("failing checks");
    expect(texts(facts({ prs: [pr({ conflicting: true })] })).needsYou[0]).toContain("conflicts with main");
  });

  it("is stranded as a draft nobody is on", () => {
    expect(texts(facts({ prs: [pr({ draft: true })] })).stranded[0]).toContain("draft");
  });

  it("says when commits here were not pushed to it", () => {
    const { needsYou } = texts(facts({ prs: [pr()], branches: [branch({ unpushed: 2 })] }));
    expect(needsYou[0]).toContain("is ready to merge, but 2 commits on this computer are not in it");
  });

  it("does not promise a merge before GitHub has checked for conflicts", () => {
    const { needsYou } = texts(facts({ prs: [pr({ mergeChecked: false })] }));
    expect(needsYou[0]).not.toContain("ready to merge");
    expect(needsYou[0]).toContain("has not finished checking for conflicts");
  });

  it("is running when this checkout is the one fixing it", () => {
    const work = facts({ prs: [pr({ draft: true })], worktrees: [worktree({ path: MAIN, branch: "main", main: true }), worktree({ current: true, landed: false })] });
    expect(texts(work).stranded).toEqual([]);
    expect(texts(work).running[0]).toContain("PR 20");
  });

  it("leaves out merged and closed ones", () => {
    expect(total(texts(facts({ prs: [pr({ state: "MERGED" }), pr({ state: "CLOSED" })] })))).toBe(0);
  });
});

describe("issues", () => {
  it("needs you when it has a question or needs a person", () => {
    expect(texts(facts({ issues: [issue({ labels: ["needs-info"] })] })).needsYou[0]).toContain("is waiting for an answer");
    expect(texts(facts({ issues: [issue({ labels: ["ready-for-human"] })] })).needsYou[0]).toContain("needs a person");
  });

  it("puts everything to triage on one line", () => {
    const { needsYou } = texts(facts({ issues: [issue({ number: 1, labels: ["bug"] }), issue({ number: 2, labels: ["needs-triage"] })] }));
    expect(needsYou).toHaveLength(1);
    expect(needsYou[0]).toContain("2 issues to triage");
    expect(needsYou[0]).toContain("https://x/issues/1");
    expect(needsYou[0]).toContain("https://x/issues/2");
  });

  it("is ready without open blockers and blocked with them", () => {
    const groups = texts(facts({ issues: [issue(), issue({ number: 13, blockedBy: [12] })] }));
    expect(groups.ready).toEqual(["[#12 Timer resets](https://x/issues/12)"]);
    expect(groups.blocked).toEqual(["[#13 Timer resets](https://x/issues/13), waiting on #12"]);
  });

  it("is listed once, by its PR, when it has an open one", () => {
    const groups = texts(facts({ issues: [issue()], prs: [pr()] }));
    expect(total(groups)).toBe(1);
    expect(groups.needsYou[0]).toContain("PR 20");
  });

  it("stays listed when its session is done but the issue is still open", () => {
    const work = facts({ issues: [issue()], prs: [pr({ state: "MERGED", closes: [] })] });
    const groups = texts(work, [session({ title: "#12 Timer", pr: 20 })]);
    expect(groups.ready).toEqual(["[#12 Timer resets](https://x/issues/12)"]);
    expect(groups.canClose).toHaveLength(1);
  });

  it("is running when this checkout is the one working on it", () => {
    const work = facts({
      issues: [issue()],
      branches: [branch()],
      worktrees: [worktree({ path: MAIN, main: true }), worktree({ current: true, landed: false })],
    });
    const groups = texts(work);
    expect(groups.running).toEqual(["[#12 Timer resets](https://x/issues/12), in this session, with 1 commit not on main"]);
    expect(groups.ready).toEqual([]);
  });

  it("says when a branch already holds work for it", () => {
    expect(texts(facts({ issues: [issue()], branches: [branch()] })).ready[0]).toContain("with work already on `fix/12-timer`");
  });

  it("leaves out closed ones", () => {
    expect(total(texts(facts({ issues: [issue({ state: "CLOSED" })] })))).toBe(0);
  });
});

describe("sessions", () => {
  it("needs you when it waits, failed or finished unread", () => {
    const { needsYou } = texts(facts(), [
      session({ id: "a", state: "needs_input" }),
      session({ id: "b", state: "failed" }),
      session({ id: "c", state: "unread" }),
    ]);
    expect(needsYou).toHaveLength(3);
    expect(needsYou[0]).toBe("[Timer work](#a) is waiting for your answer");
    expect(needsYou[1]).toContain("stopped with an error");
    expect(needsYou[2]).toContain("finished, not read yet");
  });

  it("is running once, together with its issue", () => {
    const groups = texts(facts({ issues: [issue()] }), [session({ title: "#12 Timer resets", state: "working" })]);
    expect(groups.running).toEqual(["[#12 Timer resets](#local_1), for [#12 Timer resets](https://x/issues/12)"]);
    expect(groups.ready).toEqual([]);
  });

  it("finds its issue by title, then PR, then branch", () => {
    const work = facts({
      issues: [issue(), issue({ number: 13, title: "Other" }), issue({ number: 14, title: "Third" })],
      prs: [pr({ closes: [13], branch: "fix/14-third" })],
      worktrees: [worktree({ path: MAIN, branch: "main", main: true }), worktree({ branch: "fix/14-third" })],
    });
    const issueFor = (s: Item): string => texts(work, [session({ state: "working", ...s })]).running[0];
    expect(issueFor({ title: "#12 Timer", pr: 20, cwd: TREE })).toContain("/issues/12");
    expect(issueFor({ pr: 20, cwd: TREE })).toContain("/issues/13");
    expect(issueFor({ cwd: TREE })).toContain("/issues/14");
  });

  it("can close once its PR is merged or its issue is closed", () => {
    const merged = texts(facts({ prs: [pr({ state: "MERGED" })] }), [session({ pr: 20 })]);
    expect(merged.canClose).toEqual(["[Timer work](#local_1): PR 20 merged"]);
    const closed = texts(facts({ issues: [issue({ state: "CLOSED" })] }), [session({ title: "#12 Timer" })]);
    expect(closed.canClose[0]).toContain("issue 12 is closed");
  });

  it("can close when idle with no PR or issue, saying since when", () => {
    expect(texts(facts(), [session()]).canClose).toEqual(["[Timer work](#local_1): no PR or issue, idle since 2026-12-04"]);
  });

  it.each(["needs_input", "failed", "unread", undefined])("keeps the worktree and branch of a session in state %s", (state) => {
    const work = facts({
      branches: [branch({ unlanded: 0 })],
      worktrees: [worktree({ path: MAIN, branch: "main", main: true }), worktree()],
    });
    const groups = texts(work, [session({ state, cwd: TREE })]);
    expect(groups.canClose).toEqual([]);
    expect(total(groups)).toBe(1);
  });

  it("stays open while its branch holds commits that are not on main", () => {
    const groups = texts(facts({ branches: [branch({ unlanded: 3 })] }), [session({ branch: "fix/12-timer" })]);
    expect(groups.canClose).toEqual([]);
    expect(groups.stranded[0]).toContain("3 commits not on main, no PR, last session [Timer work](#local_1)");
  });

  it("stays open while another session uses its worktree", () => {
    const work = facts({ worktrees: [worktree({ path: MAIN, branch: "main", main: true }), worktree()] });
    const groups = texts(work, [session({ id: "a", cwd: TREE }), session({ id: "b", cwd: TREE, state: "needs_input" })]);
    expect(groups.canClose).toEqual([]);
    expect(groups.running).toEqual(["[Timer work](#a) is idle, but its worktree is in use"]);
  });

  it("stays listed when its own PR merged but its branch has a newer open one", () => {
    const work = facts({ prs: [pr(), pr({ number: 19, state: "MERGED" })], branches: [branch()] });
    const groups = texts(work, [session({ pr: 19, branch: "fix/12-timer" })]);
    expect(groups.canClose).toEqual([]);
    expect(groups.needsYou[0]).toContain("last session [Timer work](#local_1)");
  });

  it("shows its id when it has no title", () => {
    expect(texts(facts(), [session({ title: undefined })]).canClose[0]).toContain("[local_1](#local_1)");
  });

  it("stays open while its own worktree holds unfinished work", () => {
    const work = facts({ worktrees: [worktree({ path: MAIN, main: true }), worktree({ changedFiles: ["a.ts"] })] });
    const groups = texts(work, [session({ cwd: TREE })]);
    expect(groups.canClose).toEqual([]);
    expect(groups.stranded).toEqual(["Worktree `.claude/worktrees/timer`: 1 uncommitted file, last session [Timer work](#local_1)"]);
  });

  it("is stranded when idle on an issue that is still open with no PR", () => {
    const groups = texts(facts({ issues: [issue()] }), [session({ title: "#12 Timer" })]);
    expect(groups.stranded[0]).toContain("idle, but issue 12 is still open");
  });
});

describe("branches", () => {
  it("is stranded with commits that are not on main and no PR", () => {
    expect(texts(facts({ branches: [branch({ unlanded: 2 })] })).stranded).toEqual(["Branch `fix/12-timer`: 2 commits not on main, no PR"]);
    expect(texts(facts({ branches: [branch({ local: false })] })).stranded[0]).toContain("only on GitHub");
  });

  it("says when the commits came after the merge, or the PR was closed", () => {
    const after = texts(facts({ branches: [branch()], prs: [pr({ state: "MERGED" })] }));
    expect(after.stranded).toEqual(["Branch `fix/12-timer`: 1 commit added after PR 20 merged"]);
    const closed = texts(facts({ branches: [branch()], prs: [pr({ state: "CLOSED" })] }));
    expect(closed.stranded[0]).toContain("PR 20 was closed without merging");
  });

  it("is not stranded with an open PR or a session at work in it", () => {
    expect(texts(facts({ branches: [branch()], prs: [pr()] })).stranded).toEqual([]);
    const work = facts({ branches: [branch()], worktrees: [worktree({ path: MAIN, main: true }), worktree({ landed: false })] });
    expect(texts(work, [session({ state: "working", cwd: TREE })]).stranded).toEqual([]);
  });

  it("says when main itself was never pushed, and never offers to close it", () => {
    const groups = texts(facts({ branches: [branch({ name: "main", issue: null, unlanded: 2, unpushed: 2 })] }));
    expect(groups.stranded).toEqual(["Branch `main`: 2 commits not pushed to GitHub"]);
  });

  it("puts merged local branches on one line", () => {
    const { canClose } = texts(facts({ branches: [branch({ unlanded: 0 }), branch({ name: "b", unlanded: 0 }), branch({ name: "c", unlanded: 0, local: false })] }));
    expect(canClose).toEqual(["2 merged branches: `fix/12-timer`, `b`"]);
  });
});

describe("worktrees", () => {
  it("keeps a merged branch while its worktree has uncommitted files", () => {
    const work = facts({
      branches: [branch({ unlanded: 0 })],
      worktrees: [worktree({ path: MAIN, branch: "main", main: true }), worktree({ changedFiles: ["a.ts"] })],
    });
    expect(texts(work).canClose).toEqual([]);
  });

  it("can close when clean and merged, but not the main or current one", () => {
    const work = facts({
      worktrees: [worktree({ path: MAIN, main: true }), worktree(), worktree({ path: "/repo/.claude/worktrees/here", current: true })],
    });
    expect(texts(work).canClose).toEqual(["Worktree `.claude/worktrees/timer`: clean and merged"]);
  });

  it("keeps one that a session is working in", () => {
    expect(texts(facts({ worktrees: [worktree({ path: MAIN, main: true }), worktree()] }), [session({ state: "working", cwd: TREE })]).canClose).toEqual([]);
  });

  it("warns on each one when sessions were not checked", () => {
    const work = facts({ branches: [branch({ unlanded: 0 })], worktrees: [worktree({ path: MAIN, branch: "main", main: true }), worktree()] });
    expect(texts(work, null).canClose).toEqual(["Worktree `.claude/worktrees/timer`: clean and merged, but a session may be using it"]);
  });

  it("reports this checkout's work when its branch names no issue", () => {
    const work = facts({
      branches: [branch({ name: "claude/foo", issue: null })],
      worktrees: [worktree({ path: MAIN, branch: "main", main: true }), worktree({ branch: "claude/foo", current: true, landed: false, changedFiles: ["a"] })],
    });
    expect(texts(work).running).toEqual(["Branch `claude/foo`, in this session, with 1 commit not on main and 1 uncommitted file"]);
  });

  it("is stranded on a branch that shares no history with main", () => {
    const work = facts({ worktrees: [worktree({ path: MAIN, branch: "main", main: true }), worktree({ branch: "gh-pages", landed: false })] });
    expect(texts(work).stranded[0]).toContain("`gh-pages` shares no history with main");
  });

  it("reports a detached main checkout that holds commits", () => {
    expect(texts(facts({ worktrees: [worktree({ path: MAIN, branch: null, main: true, landed: false })] })).stranded[0]).toContain("Main checkout: commits that are not on main and no branch");
  });

  it("is stranded when detached with commits that are not on main", () => {
    expect(texts(facts({ worktrees: [worktree({ path: MAIN, main: true }), worktree({ branch: null, landed: false })] })).stranded[0]).toContain("no branch");
  });

  it("reports the main checkout's files without blaming an idle session that shares it", () => {
    const work = facts({ worktrees: [worktree({ path: MAIN, branch: "main", main: true, current: true, changedFiles: ["a", "b"] })] });
    const idle = texts(work, [session()]);
    expect(idle.stranded).toEqual(["Main checkout: 2 uncommitted files"]);
    expect(idle.canClose).toHaveLength(1);
  });

  it("shows a running session's uncommitted files with the session", () => {
    const work = facts({ worktrees: [worktree({ path: MAIN, branch: "main", main: true, changedFiles: ["a", "b"] })] });
    const groups = texts(work, [session({ state: "working" })]);
    expect(groups.stranded).toEqual([]);
    expect(groups.running[0]).toContain("with 2 uncommitted files");
  });
});

describe("stashes and known bugs", () => {
  it("puts stashes on one line", () => {
    const stashes = [
      { ref: "stash@{0}", message: "On main: new", date: "2026-12-05" },
      { ref: "stash@{1}", message: "On main: old", date: "2026-11-05" },
    ];
    expect(texts(facts({ stashes })).stranded).toEqual(["2 stashes, oldest from 2026-11-05"]);
  });

  it("lists a known bug until an open issue names it", () => {
    const knownBugs = [{ title: "the timer moves on", file: "e2e/timer.spec.ts", line: 9 }];
    expect(texts(facts({ knownBugs })).stranded).toEqual(["Known bug with no issue: the timer moves on (`e2e/timer.spec.ts:9`)"]);
    const filed = texts(facts({ knownBugs, issues: [issue({ body: "Parked test: The timer moves on" })] }));
    expect(filed.stranded).toEqual([]);
  });
});

describe("renderReport", () => {
  it("puts Needs you first, oldest first, and leaves out empty groups", () => {
    const report = renderReport(
      facts({ prs: [pr({ number: 21, createdAt: "2026-12-09" }), pr({ number: 20, createdAt: "2026-12-02" })], issues: [issue({ number: 40 })] }),
      [],
    );
    expect(report.indexOf("**Needs you**")).toBeLessThan(report.indexOf("**Ready**"));
    expect(report.indexOf("PR 20")).toBeLessThan(report.indexOf("PR 21"));
    expect(report).not.toContain("**Stranded**");
  });

  it("says what was not checked instead of reporting nothing", () => {
    const report = renderReport(facts({ errors: ["issues not checked: not logged in"] }), null);
    expect(report).toContain("issues not checked: not logged in");
    expect(report).toContain("Sessions not checked");
    expect(report).not.toContain("Nothing outstanding");
  });

  it("does not call anything closable or missing that it could not check", () => {
    const work = facts({
      errors: ["issues not checked: offline", "pull requests not checked: offline"],
      unchecked: ["prs", "issues"],
      branches: [branch()],
      knownBugs: [{ title: "a bug", file: "e2e/a.spec.ts", line: 1 }],
    });
    const groups = texts(work, [session({ title: "#5 Something", pr: 3 })]);
    expect(groups.canClose).toEqual([]);
    const all = Object.values(groups).flat().join("\n");
    expect(all).toContain("#local_1");
    expect(all).not.toContain("no PR");
    expect(all).not.toContain("no issue");
  });

  it("does not let a title add a link of its own", () => {
    const report = renderReport(facts({ issues: [issue({ title: "evil\\](http://evil.example) x" })] }), []);
    expect(report).toContain("[#12 evil\\\\\\](http://evil.example) x](https://x/issues/12)");
  });

  it("says so when there is nothing", () => {
    expect(renderReport(facts(), [])).toContain("Nothing outstanding");
  });

  it("keeps titles from breaking the links", () => {
    expect(renderReport(facts({ issues: [issue({ title: "Fix [urgent]\n# now" })] }), [])).toContain("[#12 Fix \\[urgent\\] # now](https://x/issues/12)");
  });
});

it("never drops a piece of work, whatever the combination", () => {
  const states = ["idle", "working", "needs_input", undefined];
  for (const prState of [null, "OPEN", "MERGED", "CLOSED"])
    for (const issueState of ["OPEN", "CLOSED"])
      for (const unlanded of [0, 2])
        for (const changedFiles of [[], ["a.ts"]])
          for (const current of [false, true])
            for (const first of states)
              for (const second of states) {
                const work = facts({
                  issues: [issue({ state: issueState })],
                  prs: prState ? [pr({ state: prState })] : [],
                  branches: [branch({ unlanded })],
                  worktrees: [
                    worktree({ path: MAIN, branch: "main", main: true, current: !current }),
                    worktree({ current, landed: unlanded === 0, changedFiles }),
                  ],
                });
                const report = renderReport(work, [
                  session({ id: "in_tree", state: first, cwd: TREE }),
                  session({ id: "by_title", state: second, title: "#12 Timer" }),
                ]);
                const where = JSON.stringify({ prState, issueState, unlanded, changedFiles, current, first, second });
                expect(report, where).toContain("#in_tree");
                expect(report, where).toContain("#by_title");
                if (prState === "OPEN") expect(report, where).toContain("/pull/20");
                if (issueState === "OPEN" && prState !== "OPEN") expect(report, where).toContain("/issues/12");
                if (unlanded > 0 && prState !== "OPEN") expect(report, where).toMatch(/2 commits/);
                if (changedFiles.length > 0) expect(report, where).toContain("1 uncommitted file");
                const closable = report.split("**Can close**")[1] ?? "";
                if (unlanded > 0 || changedFiles.length > 0 || current || first !== "idle") {
                  expect(closable, where).not.toMatch(/Worktree|merged branch|#in_tree/);
                }
              }
});
