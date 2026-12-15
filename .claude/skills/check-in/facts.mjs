/**
 * Collects what git and GitHub know about outstanding work. Reads only: the one thing it changes is
 * the remote-tracking refs, by fetching.
 *
 * A source that cannot be read adds a line to `errors` and its name to `unchecked`, and leaves its list
 * empty, so the report can say "not checked" instead of "nothing there".
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";

const FIELD = "\x1f";
const BUG_PATHS = ["e2e", "src"];
const ISSUE_FIELDS = "number,title,url,state,labels,createdAt,blockedBy,body";
const PR_FIELDS =
  "number,title,url,state,headRefName,headRefOid,isDraft,statusCheckRollup,mergeable,createdAt,closingIssuesReferences,baseRefName,isCrossRepository";

function run(command, args, cwd) {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const lines = (text) => text.split("\n").filter(Boolean);

function firstLine(error) {
  return (lines(String(error.stderr ?? ""))[0] ?? lines(String(error.message))[0] ?? "unknown error").trim();
}

/** The issue number in a branch name such as `fix/12-timer`, or null. */
export function issueFromBranch(name) {
  const match = /^(?:[^/]+\/)?(\d+)-/.exec(name);
  return match ? Number(match[1]) : null;
}

function checkState(checks) {
  if (checks.length === 0) return "none";
  // Check runs carry status and conclusion; commit statuses (such as Vercel's) carry only state.
  const results = checks.map((check) => {
    if (check.status && check.status !== "COMPLETED") return "PENDING";
    return check.conclusion || check.state || "PENDING";
  });
  if (results.some((r) => !["SUCCESS", "NEUTRAL", "SKIPPED", "PENDING", "EXPECTED"].includes(r))) return "failing";
  return results.some((r) => r === "PENDING" || r === "EXPECTED") ? "pending" : "passing";
}

function readIssues(gh) {
  const args = ["issue", "list", "--state", "all", "--limit", "500", "--json", ISSUE_FIELDS];
  return JSON.parse(gh(args)).map((issue) => ({
    number: issue.number,
    title: issue.title,
    url: issue.url,
    state: issue.state,
    labels: issue.labels.map((label) => label.name),
    createdAt: issue.createdAt,
    blockedBy: (issue.blockedBy?.nodes ?? []).filter((b) => b.state === "OPEN").map((b) => b.number),
    body: issue.body ?? "",
  }));
}

function readPrs(gh) {
  const args = ["pr", "list", "--state", "all", "--limit", "200", "--json", PR_FIELDS];
  return JSON.parse(gh(args)).map((pr) => ({
    number: pr.number,
    title: pr.title,
    url: pr.url,
    state: pr.state,
    // A fork's branch can share a name with one here without being the same work.
    branch: pr.isCrossRepository ? null : pr.headRefName,
    base: pr.baseRefName,
    headSha: pr.headRefOid,
    draft: pr.isDraft,
    checks: checkState(pr.statusCheckRollup ?? []),
    conflicting: pr.mergeable === "CONFLICTING",
    mergeChecked: pr.mergeable !== "UNKNOWN",
    createdAt: pr.createdAt,
    closes: (pr.closingIssuesReferences ?? []).map((issue) => issue.number),
  }));
}

/**
 * The commits on `ref` whose change is not on `base`, or null when the two share no history.
 * `mergedSha` is the head of the pull request that merged this branch into `base`, if there was one.
 */
function unlandedCommits(git, base, ref, mergedSha) {
  try {
    git(["merge-base", base, ref]);
  } catch (error) {
    if (error.status === 1) return null;
    throw error;
  }
  const since = (limit) => {
    // Compares patches, so a cherry-picked or rebased commit counts as landed.
    const picked = lines(git(["cherry", base, ref, ...limit])).filter((line) => line.startsWith("+"));
    // `git cherry` skips merge commits, which can carry edits of their own.
    const merges = lines(git(["rev-list", "--merges", ref, `^${base}`, ...limit.map((sha) => `^${sha}`)]));
    const edited = merges.filter((sha) => git(["show", "--remerge-diff", "--format=", sha]).trim());
    return new Set([...picked.map((line) => line.slice(2)), ...edited]);
  };
  const unlanded = since([]);
  if (unlanded.size === 0 || !mergedSha) return unlanded;
  try {
    // A squash merge matches no single commit, so count only what came after the pull request.
    return since([mergedSha]);
  } catch {
    return unlanded; // The pull request's head was never fetched here.
  }
}

const branchName = (base) => base.replace(/^origin\//, "");

/** Branch name → head of the latest pull request that merged it into `base`. */
function mergedHeads(prs, base) {
  const merged = prs.filter((pr) => pr.state === "MERGED" && pr.branch && pr.base === branchName(base));
  return new Map(merged.sort((a, b) => a.number - b.number).map((pr) => [pr.branch, pr.headSha]));
}

function readBranches(git, base, merged) {
  const format = ["%(refname)", "%(committerdate:iso-strict)"].join(FIELD);
  const byName = new Map();
  for (const line of lines(git(["for-each-ref", `--format=${format}`, "refs/heads", "refs/remotes/origin"]))) {
    const [ref, lastCommitAt] = line.split(FIELD);
    const name = ref.replace(/^refs\/(heads|remotes\/origin)\//, "");
    const branch = byName.get(name) ?? { refs: [], lastCommitAt };
    branch.refs.push(ref);
    if (lastCommitAt > branch.lastCommitAt) branch.lastCommitAt = lastCommitAt;
    byName.set(name, branch);
  }
  byName.delete("HEAD");

  return [...byName].flatMap(([name, { refs, lastCommitAt }]) => {
    // A branch here and its copy on GitHub can each hold commits the other lacks.
    const found = refs.map((ref) => unlandedCommits(git, base, ref, merged.get(name)));
    if (found.every((commits) => commits === null)) return [];
    const unlanded = new Set(found.flatMap((commits) => [...(commits ?? [])])).size;
    if (name === branchName(base) && unlanded === 0) return [];
    const unpushed = refs.length === 2 ? Number(git(["rev-list", "--count", refs[0], `^${refs[1]}`])) : 0;
    const local = refs[0].startsWith("refs/heads/");
    return [{ name, local, issue: issueFromBranch(name), unlanded, unpushed, lastCommitAt }];
  });
}

function changedFiles(git, path) {
  const entries = git(["-C", path, "status", "--porcelain", "-z", "--untracked-files=normal"]).split("\0").filter(Boolean);
  const files = [];
  for (let i = 0; i < entries.length; i += 1) {
    files.push(entries[i].slice(3));
    // A rename or copy is followed by the old name.
    if (/[RC]/.test(entries[i].slice(0, 2))) i += 1;
  }
  return files;
}

function readWorktrees(git, base, merged) {
  const current = realpathSync(git(["rev-parse", "--show-toplevel"]).trim());
  return git(["worktree", "list", "--porcelain"])
    .split("\n\n")
    .filter((block) => block.trim() && !/^(bare|prunable)/m.test(block))
    .map((block, index) => {
      const path = /^worktree (.*)$/m.exec(block)[1];
      const head = /^HEAD (.*)$/m.exec(block)[1];
      const branch = /^branch refs\/heads\/(.*)$/m.exec(block)?.[1] ?? null;
      return {
        path,
        branch,
        main: index === 0,
        current: realpathSync(path) === current,
        landed: unlandedCommits(git, base, head, merged.get(branch))?.size === 0,
        changedFiles: changedFiles(git, path),
      };
    });
}

function readStashes(git) {
  const format = ["%gd", "%gs", "%cI"].join(FIELD);
  return lines(git(["stash", "list", `--format=${format}`])).map((line) => {
    const [ref, message, date] = line.split(FIELD);
    return { ref, message, date };
  });
}

/** Tests parked with `test.fixme("what should happen", …)`: this repo's record of known bugs. */
function readKnownBugs(git, base) {
  const files = lines(git(["ls-tree", "-r", "--name-only", base, "--", ...BUG_PATHS])).filter((f) => /\.(test|spec)\.tsx?$/.test(f));
  return files.flatMap((file) => {
    const source = git(["show", `${base}:${file}`]);
    return [...source.matchAll(/\btest\.fixme\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((match) => ({
      title: match[2].replace(/\\(.)/g, "$1"),
      file,
      line: source.slice(0, match.index).split("\n").length,
    }));
  });
}

export function collectFacts({ cwd, gh = (args) => run("gh", args, cwd), base = "origin/main" }) {
  const git = (args) => run("git", args, cwd);
  const errors = [];
  const unchecked = [];
  const attempt = (problem, fn, source) => {
    try {
      return fn();
    } catch (error) {
      errors.push(`${problem}: ${firstLine(error)}`);
      if (source) unchecked.push(source);
      return [];
    }
  };

  attempt("could not fetch from GitHub, so branches may be out of date", () => git(["fetch", "--quiet", "origin"]));
  const prs = attempt("pull requests not checked", () => readPrs(gh), "prs");
  const merged = mergedHeads(prs, base);
  return {
    base,
    prs,
    issues: attempt("issues not checked", () => readIssues(gh), "issues"),
    branches: attempt("branches not checked", () => readBranches(git, base, merged), "branches"),
    worktrees: attempt("worktrees not checked", () => readWorktrees(git, base, merged), "worktrees"),
    stashes: attempt("stashes not checked", () => readStashes(git), "stashes"),
    knownBugs: attempt("known bugs not checked", () => readKnownBugs(git, base), "knownBugs"),
    errors,
    unchecked,
  };
}
