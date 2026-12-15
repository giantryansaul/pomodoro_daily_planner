import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectFacts, issueFromBranch } from "./facts.mjs";

const root = realpathSync(mkdtempSync(join(tmpdir(), "check-in-")));
const repo = join(root, "repo");

function git(args: string[], cwd = repo): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
  }).trim();
}

function commit(file: string, content: string, cwd = repo): string {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), content);
  git(["add", file], cwd);
  git(["commit", "-m", `add ${file}`], cwd);
  return git(["rev-parse", "HEAD"], cwd);
}

const ISSUES = [
  {
    number: 12,
    title: "Timer resets",
    url: "https://example.com/issues/12",
    state: "OPEN",
    labels: [{ name: "bug" }, { name: "ready-for-agent" }],
    createdAt: "2026-12-01T00:00:00Z",
    blockedBy: { nodes: [{ number: 11, state: "OPEN" }, { number: 10, state: "CLOSED" }] },
    body: "It resets.",
  },
];

function pr(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    number: 20,
    title: "fix: timer",
    url: "https://example.com/pull/20",
    state: "OPEN",
    headRefName: "fix/12-timer",
    headRefOid: "abc",
    isDraft: false,
    statusCheckRollup: [],
    mergeable: "MERGEABLE",
    createdAt: "2026-12-02T00:00:00Z",
    closingIssuesReferences: [{ number: 12 }],
    baseRefName: "main",
    isCrossRepository: false,
    ...overrides,
  };
}

const PRS = [
  pr({ number: 20, statusCheckRollup: [{ conclusion: "SUCCESS", status: "COMPLETED" }, { state: "SUCCESS" }] }),
  pr({ number: 21, statusCheckRollup: [{ conclusion: "FAILURE", status: "COMPLETED" }, { conclusion: "", status: "IN_PROGRESS" }] }),
  pr({ number: 22, statusCheckRollup: [{ conclusion: "SUCCESS", status: "COMPLETED" }, { conclusion: "", status: "QUEUED" }] }),
  pr({ number: 23, mergeable: "CONFLICTING", isCrossRepository: true }),
];

let squashedSha = "";
let stackedSha = "";
const squashedPrs = (): unknown[] => [
  pr({ number: 30, state: "MERGED", headRefName: "feat/squashed", headRefOid: squashedSha }),
  pr({ number: 31, state: "MERGED", headRefName: "feat/squashed-then-more", headRefOid: squashedSha }),
  pr({ number: 32, state: "MERGED", headRefName: "feat/squashed-then-edited-merge", headRefOid: squashedSha }),
  pr({ number: 34, state: "MERGED", headRefName: "feat/squashed-then-clean-merge", headRefOid: squashedSha }),
  pr({ number: 33, state: "MERGED", headRefName: "feat/stacked", headRefOid: stackedSha, baseRefName: "feat/base" }),
];

const gh = (args: string[]): string => JSON.stringify(args[0] === "issue" ? ISSUES : [...PRS, ...squashedPrs()]);

type Facts = ReturnType<typeof collectFacts>;
type Branch = { name: string; local: boolean; issue: number | null; unlanded: number; unpushed: number };
type Worktree = { path: string; branch: string | null; main: boolean; current: boolean; landed: boolean; changedFiles: string[] };

let facts: Facts;
let before: string;

const snapshot = (): string =>
  [git(["status", "--porcelain"]), git(["branch", "-v"]), git(["stash", "list"]), git(["rev-parse", "HEAD"])].join("\n---\n");
const branch = (name: string): Branch | undefined => facts.branches.find((b: Branch) => b.name === name);
const worktree = (name: string): Worktree => facts.worktrees.find((w: Worktree) => w.path === join(root, name)) as Worktree;

beforeAll(() => {
  git(["init", "--bare", "-b", "main", join(root, "origin.git")], root);
  git(["init", "-b", "main", repo], root);
  git(["remote", "add", "origin", join(root, "origin.git")]);
  commit(
    "e2e/timer.spec.ts",
    'test("works", () => {});\ntest.fixme("the timer\'s end moves on", async () => {});\n  test.fixme(\n    "split over lines",\n    async () => {});\n',
  );

  git(["checkout", "-b", "fix/12-timer"]);
  commit("timer.txt", "fixed");

  git(["checkout", "-b", "feat/picked", "main"]);
  const picked = commit("picked.txt", "picked");

  git(["checkout", "-b", "feat/merged", "main"]);
  commit("merged.txt", "merged");

  git(["checkout", "main"]);
  commit("other.txt", "moves main on so the cherry-pick gets a new id");
  git(["cherry-pick", picked]);
  git(["merge", "--no-ff", "-m", "merge", "feat/merged"]);
  git(["checkout", "-b", "feat/squashed"]);
  commit("squash-1.txt", "one");
  squashedSha = commit("squash-2.txt", "two");
  git(["checkout", "main"]);
  git(["merge", "--squash", "feat/squashed"]);
  git(["commit", "-m", "squashed"]);
  const mergedSha = git(["rev-parse", "feat/merged"]);
  git(["push", "origin", "main"]);

  git(["checkout", "-b", "feat/after-merge", "feat/merged"]);
  commit("late.txt", "added after the PR merged");

  git(["checkout", "-b", "feat/squashed-then-more", "feat/squashed"]);
  commit("squash-late.txt", "added after the squash merge");

  git(["checkout", "-b", "feat/squashed-then-clean-merge", "feat/squashed"]);
  git(["merge", "--no-ff", "-m", "merge main", "main"]);
  git(["checkout", "-b", "feat/squashed-then-edited-merge", "feat/squashed"]);
  git(["merge", "--no-ff", "--no-commit", "main"]);
  commit("slipped-in.txt", "an edit made inside the merge commit");

  git(["checkout", "-b", "feat/stacked", "main"]);
  stackedSha = commit("stacked.txt", "merged into another branch, never into main");

  git(["checkout", "-b", "feat/behind", "main"]);
  commit("behind.txt", "only on GitHub");
  git(["push", "origin", "feat/behind"]);
  git(["reset", "--hard", "main"]);

  git(["checkout", "-b", "feat/remote-only", "main"]);
  commit("remote.txt", "remote");
  git(["push", "origin", "feat/remote-only", "fix/12-timer"]);
  git(["checkout", "main"]);
  git(["branch", "-D", "feat/remote-only"]);

  git(["checkout", "--orphan", "gh-pages"]);
  commit("page.txt", "page");
  git(["checkout", "main"]);

  writeFileSync(join(repo, "other.txt"), "stashed");
  git(["stash", "push", "-m", "half an idea"]);

  commit("local-main.txt", "never pushed");

  git(["worktree", "add", join(root, "unrelated"), "gh-pages"]);
  git(["worktree", "add", join(root, "dirty"), "fix/12-timer"]);
  commit("unpushed.txt", "not pushed", join(root, "dirty"));
  writeFileSync(join(root, "dirty", "timer.txt"), "changed");
  writeFileSync(join(root, "dirty", "new file.txt"), "new");
  git(["worktree", "add", join(root, "squashed"), "feat/squashed"]);
  git(["worktree", "add", "--detach", join(root, "detached"), mergedSha]);

  before = snapshot();
  facts = collectFacts({ cwd: repo, gh });
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("issueFromBranch", () => {
  it("reads the number after the type", () => {
    expect(issueFromBranch("fix/12-timer")).toBe(12);
    expect(issueFromBranch("12-timer")).toBe(12);
  });

  it("ignores numbers that are not an issue", () => {
    expect(issueFromBranch("feat/apple-emoji-icon")).toBeNull();
    expect(issueFromBranch("claude/focused-engelbart-789d7d")).toBeNull();
    expect(issueFromBranch("feat/2fa")).toBeNull();
  });
});

describe("branches", () => {
  it("counts commits that are not on main", () => {
    expect(branch("fix/12-timer")).toMatchObject({ local: true, issue: 12, unlanded: 2, unpushed: 1 });
  });

  it("treats a cherry-picked commit as landed", () => {
    expect(branch("feat/picked")).toMatchObject({ unlanded: 0 });
  });

  it("counts a commit added on top of a merged branch", () => {
    expect(branch("feat/merged")).toMatchObject({ unlanded: 0 });
    expect(branch("feat/after-merge")).toMatchObject({ unlanded: 1 });
  });

  it("treats a squash-merged branch as landed, but not commits added to it later", () => {
    expect(branch("feat/squashed")).toMatchObject({ unlanded: 0 });
    expect(branch("feat/squashed-then-more")).toMatchObject({ unlanded: 1 });
  });

  it("does not trust a PR that merged into another branch", () => {
    expect(branch("feat/stacked")).toMatchObject({ unlanded: 1 });
  });

  it("counts an edit made inside a merge commit, but not a clean merge of main", () => {
    expect(branch("feat/squashed-then-edited-merge")).toMatchObject({ unlanded: 1 });
    expect(branch("feat/squashed-then-clean-merge")).toMatchObject({ unlanded: 0 });
  });

  it("counts commits that only the branch on GitHub has", () => {
    expect(branch("feat/behind")).toMatchObject({ local: true, unlanded: 1, unpushed: 0 });
  });

  it("lists main only for commits that were never pushed", () => {
    expect(branch("main")).toMatchObject({ unlanded: 1, unpushed: 1 });
    git(["branch", "-f", "saved-main", "main"]);
    git(["reset", "--hard", "origin/main"]);
    const clean = collectFacts({ cwd: repo, gh });
    git(["reset", "--hard", "saved-main"]);
    git(["branch", "-D", "saved-main"]);
    expect(clean.branches.find((b: Branch) => b.name === "main")).toBeUndefined();
  });

  it("leaves out branches with unrelated history, but not their worktrees", () => {
    expect(branch("gh-pages")).toBeUndefined();
    expect(worktree("unrelated")).toMatchObject({ branch: "gh-pages", landed: false });
  });

  it("lists a remote branch only when there is no local one", () => {
    expect(branch("feat/remote-only")).toMatchObject({ local: false, unlanded: 1 });
    expect(facts.branches.filter((b: Branch) => b.name === "fix/12-timer")).toHaveLength(1);
  });
});

describe("worktrees", () => {
  it("lists uncommitted files, including new ones", () => {
    expect(worktree("dirty")).toMatchObject({ branch: "fix/12-timer", landed: false });
    expect(worktree("dirty").changedFiles).toEqual(["timer.txt", "new file.txt"]);
  });

  it("knows a detached worktree at a merged commit has landed", () => {
    expect(worktree("detached")).toMatchObject({ branch: null, landed: true, changedFiles: [] });
  });

  it("knows a worktree on a squash-merged branch has landed", () => {
    expect(worktree("squashed")).toMatchObject({ branch: "feat/squashed", landed: true });
  });

  it("marks the main checkout and the current one", () => {
    expect(worktree("repo")).toMatchObject({ main: true, current: true });
    expect(worktree("dirty")).toMatchObject({ main: false, current: false });
  });
});

describe("stashes and known bugs", () => {
  it("lists stashes", () => {
    expect(facts.stashes).toHaveLength(1);
    expect(facts.stashes[0]).toMatchObject({ ref: "stash@{0}", message: "On main: half an idea" });
  });

  it("finds test.fixme titles, also when split over lines", () => {
    expect(facts.knownBugs).toEqual([
      { title: "the timer's end moves on", file: "e2e/timer.spec.ts", line: 2 },
      { title: "split over lines", file: "e2e/timer.spec.ts", line: 3 },
    ]);
  });
});

describe("GitHub", () => {
  it("reads labels and open blockers", () => {
    expect(facts.issues[0]).toMatchObject({ number: 12, labels: ["bug", "ready-for-agent"], blockedBy: [11] });
  });

  it("sums up the checks, the conflict and the issues it closes", () => {
    expect(facts.prs.slice(0, 4).map((p: { checks: string }) => p.checks)).toEqual(["passing", "failing", "pending", "none"]);
    expect(facts.prs.slice(0, 4).map((p: { conflicting: boolean }) => p.conflicting)).toEqual([false, false, false, true]);
    expect(facts.prs[0]).toMatchObject({ branch: "fix/12-timer", closes: [12], mergeChecked: true });
  });

  it("does not tie a fork's PR to a branch of the same name here", () => {
    expect(facts.prs[3]).toMatchObject({ number: 23, branch: null });
  });
});

describe("when something cannot be read", () => {
  it("reports a GitHub failure and still returns the git facts", () => {
    const partial = collectFacts({
      cwd: repo,
      gh: () => {
        throw new Error("not logged in");
      },
    });
    expect(partial.errors).toHaveLength(2);
    expect(partial.errors.join(" ")).toContain("not logged in");
    expect(partial.unchecked).toEqual(["prs", "issues"]);
    expect(partial.issues).toEqual([]);
    expect(partial.branches.length).toBeGreaterThan(0);
  });

  it("reports a missing base branch instead of dropping every branch", () => {
    const wrong = collectFacts({ cwd: repo, gh, base: "origin/master" });
    expect(wrong.unchecked).toContain("branches");
    expect(wrong.unchecked).toContain("worktrees");
  });

  it("reports that the remote could not be refreshed", () => {
    git(["remote", "set-url", "origin", join(root, "missing.git")]);
    const stale = collectFacts({ cwd: repo, gh });
    git(["remote", "set-url", "origin", join(root, "origin.git")]);
    expect(stale.errors).toHaveLength(1);
    expect(stale.errors[0]).toContain("could not fetch");
    expect(stale.branches.length).toBeGreaterThan(0);
  });
});

it("changes nothing in the repo", () => {
  expect(snapshot()).toBe(before);
});
