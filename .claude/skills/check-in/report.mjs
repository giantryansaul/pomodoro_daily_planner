/**
 * Turns the facts from `facts.mjs` and the app's sessions into one grouped report. Pure: reads and
 * changes nothing. Work is listed under the thing that moves it forward, and never dropped: what
 * cannot be placed, or could not be checked, says so.
 */
import { issueFromBranch } from "./facts.mjs";

const GROUPS = [
  ["needsYou", "Needs you"],
  ["running", "Running"],
  ["ready", "Ready"],
  ["blocked", "Blocked"],
  ["stranded", "Stranded"],
  ["canClose", "Can close"],
];
const ISSUE_STATES = ["needs-info", "ready-for-human", "ready-for-agent"];
/** What a session that is neither idle nor working wants. */
const ASKS = {
  needs_input: "is waiting for your answer",
  failed: "stopped with an error",
  unread: "finished, not read yet",
};

const day = (iso) => String(iso ?? "").slice(0, 10);
const count = (n, noun, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;
// Titles can come from strangers, so nothing in one may end its link or start another.
const label = (text) => text.replace(/\s+/g, " ").replace(/[\\[\]`<>]/g, "\\$&");
const issueLink = (issue) => `[#${issue.number} ${label(issue.title)}](${issue.url})`;
const prLink = (pr) => `[PR ${pr.number}: ${label(pr.title)}](${pr.url})`;
const sessionLink = (session) => `[${label(session.title || session.id)}](#${session.id})`;

/** The open pull request for a branch, else its newest. */
function newestFor(prs, branch) {
  const own = prs.filter((pr) => branch && pr.branch === branch).sort((a, b) => b.number - a.number);
  return own.find((pr) => pr.state === "OPEN") ?? own[0];
}

/** Adds the worktree, branch, PR and issue each session belongs to. */
function linkSessions(facts, sessions) {
  const byDepth = [...facts.worktrees].sort((a, b) => b.path.length - a.path.length);
  return sessions.map((session) => {
    // Worktrees sit inside the main checkout, so the deepest match is the session's own.
    const worktree = byDepth.find(({ path }) => session.cwd === path || session.cwd?.startsWith(`${path}/`));
    const branchName = session.branch ?? (worktree?.main ? undefined : worktree?.branch);
    const namedPr = facts.prs.find((pr) => pr.number === session.pr);
    const fromTitle = Number(/^#(\d+)\b/.exec(session.title ?? "")?.[1]);
    const number = fromTitle || namedPr?.closes[0] || issueFromBranch(branchName ?? "");
    return {
      ...session,
      worktree,
      branch: facts.branches.find((b) => b.name === branchName),
      branchName,
      pr: namedPr ?? newestFor(facts.prs, branchName),
      issue: facts.issues.find((i) => i.number === number),
      // Only a session known to be idle has let go of its worktree and branch.
      busy: session.state !== "idle",
    };
  });
}

export function groupWork(facts, sessions) {
  const groups = Object.fromEntries(GROUPS.map(([key]) => [key, []]));
  const add = (group, text, at) => groups[group].push({ text, at: at ?? "" });
  const checked = (...sources) => sources.every((source) => !facts.unchecked.includes(source));

  const linked = linkSessions(facts, sessions ?? []);
  const openPrs = facts.prs.filter((pr) => pr.state === "OPEN");
  const openIssues = facts.issues.filter((issue) => issue.state === "OPEN");
  const main = facts.worktrees.find((w) => w.main);
  // The session running this check-in is not in the list, so its own worktree counts as in use.
  const here = facts.worktrees.find((w) => w.current && !w.main);
  const inUse = (w) => w === here || linked.some((s) => s.busy && s.worktree === w);
  const branchInUse = (name) => name === here?.branch || linked.some((s) => s.busy && s.branchName === name);

  const idleOn = (test) => {
    const idle = linked.filter((s) => !s.busy && test(s));
    if (idle.length === 0) return "";
    return `, ${idle.length === 1 ? "last session" : "sessions"} ${idle.map(sessionLink).join(", ")}`;
  };
  const prFor = (branch) => {
    const pr = newestFor(facts.prs, branch.name);
    if (!checked("prs")) return `${count(branch.unlanded, "commit")} not on main, PR not checked`;
    if (pr?.state === "MERGED") return `${count(branch.unlanded, "commit")} added after PR ${pr.number} merged`;
    if (pr?.state === "CLOSED") return `${count(branch.unlanded, "commit")} not on main, and PR ${pr.number} was closed without merging`;
    return `${count(branch.unlanded, "commit")} not on main, no PR`;
  };
  /** ", with 2 commits not on main and 1 uncommitted file", or "". */
  const holding = (branch, worktree) => {
    const parts = [];
    if (branch?.unlanded > 0) parts.push(`${count(branch.unlanded, "commit")} not on main`);
    if (worktree?.changedFiles.length > 0) parts.push(count(worktree.changedFiles.length, "uncommitted file"));
    return parts.length > 0 ? `, with ${parts.join(" and ")}` : "";
  };

  const shownIssues = new Set();

  if (here) {
    const branch = facts.branches.find((b) => b.name === here.branch);
    const issue = openIssues.find((i) => i.number === issueFromBranch(here.branch ?? ""));
    const hasPr = openPrs.some((pr) => here.branch && pr.branch === here.branch);
    const work = hasPr ? holding(undefined, here) : holding(branch, here) || (here.landed ? "" : ", with commits that are not on main");
    if (work || (issue && !hasPr)) {
      const subject = issue ? issueLink(issue) : here.branch ? `Branch \`${here.branch}\`` : "A checkout with no branch";
      add("running", `${subject}, in this session${work}${idleOn((s) => s.worktree !== here && s.branchName && s.branchName === here.branch)}`);
      shownIssues.add(issue);
    }
  }

  const besidePr = (pr) => {
    const unpushed = facts.branches.find((b) => b.name === pr.branch)?.unpushed ?? 0;
    const missing = unpushed > 0 ? `, but ${count(unpushed, "commit")} on this computer ${unpushed === 1 ? "is" : "are"} not in it` : "";
    return missing + idleOn((s) => s.pr === pr || (pr.branch && s.branchName === pr.branch));
  };

  for (const pr of openPrs) {
    if (linked.some((s) => s.state === "working" && s.pr === pr)) continue; // Listed with its session.
    const extra = besidePr(pr);
    const isHere = here && pr.branch === here.branch;
    const ready = !pr.draft && !pr.conflicting && ["passing", "none"].includes(pr.checks);
    const put = (group, text) => add(group, `${prLink(pr)} ${text}${extra}`, pr.createdAt);

    if (isHere && !ready) put("running", "is being worked on in this session");
    else if (pr.draft) put("stranded", "is a draft with no running session");
    else if (pr.conflicting) put("needsYou", "conflicts with main, and no session is on it");
    else if (pr.checks === "failing") put("needsYou", "has failing checks, and no session is on it");
    else if (pr.checks === "pending") put("running", "is open and its checks are running");
    else if (!pr.mergeChecked) put("needsYou", "passed its checks, but GitHub has not finished checking for conflicts");
    else put("needsYou", `is ready to merge${pr.checks === "none" ? " (it has no checks)" : ""}`);
  }

  for (const session of linked) {
    const at = session.lastActivityAt;
    const name = sessionLink(session);
    const { pr, issue } = session;
    if (session.busy) {
      const status = session.state === "working" ? "" : ` ${ASKS[session.state] ?? "is in a state the app did not report"}`;
      const purpose = issue ? `, for ${issueLink(issue)}` : "";
      const work = session.worktree === here ? "" : holding(pr?.state === "OPEN" ? undefined : session.branch, session.worktree);
      const onPr = pr?.state === "OPEN" ? `, on ${prLink(pr)}${session.state === "working" ? besidePr(pr) : ""}` : "";
      add(ASKS[session.state] ? "needsYou" : "running", `${name}${status}${purpose}${work}${onPr}`, at);
      shownIssues.add(issue);
      continue;
    }

    const own = session.worktree?.main ? undefined : session.worktree;
    const unfinished = session.branch?.unlanded > 0 || (own && (own.changedFiles.length > 0 || !own.landed));
    const branchPr = openPrs.some((open) => session.branchName && open.branch === session.branchName);
    if (own && inUse(own)) {
      add("running", `${name} is idle, but its worktree is in use`, at);
      continue;
    }
    if (pr?.state === "OPEN" || branchPr || unfinished) continue; // Named beside its PR, branch or worktree.
    if (!checked("prs", "issues", "branches", "worktrees") || (session.pr && !pr)) {
      add("stranded", `${name} is idle, but not enough could be checked to say it is done`, at);
    } else if (issue?.state === "OPEN" && !pr) {
      add("stranded", `${name} is idle, but issue ${issue.number} is still open`, at);
    } else if (pr) {
      add("canClose", `${name}: PR ${pr.number} ${pr.state === "MERGED" ? "merged" : "closed"}`, at);
    } else if (issue) {
      add("canClose", `${name}: issue ${issue.number} is closed`, at);
    } else {
      add("canClose", `${name}: no PR or issue, idle since ${day(at)}`, at);
    }
  }

  const toTriage = [];
  for (const issue of openIssues) {
    const state = issue.labels.includes("needs-triage") ? undefined : ISSUE_STATES.find((name) => issue.labels.includes(name));
    const started = facts.branches.find((b) => b.issue === issue.number && b.unlanded > 0);
    if (state === "needs-info") add("needsYou", `${issueLink(issue)} is waiting for an answer`, issue.createdAt);
    else if (state === "ready-for-human") add("needsYou", `${issueLink(issue)} needs a person`, issue.createdAt);
    else if (shownIssues.has(issue) || openPrs.some((pr) => pr.closes.includes(issue.number))) continue;
    else if (!state) toTriage.push(issue);
    else if (issue.blockedBy.length > 0) {
      add("blocked", `${issueLink(issue)}, waiting on ${issue.blockedBy.map((n) => `#${n}`).join(", ")}`, issue.createdAt);
    } else add("ready", `${issueLink(issue)}${started ? `, with work already on \`${started.name}\`` : ""}`, issue.createdAt);
  }
  if (toTriage.length > 0) {
    const oldest = toTriage.map((issue) => issue.createdAt).sort()[0];
    add("needsYou", `${count(toTriage.length, "issue")} to triage: ${toTriage.map(issueLink).join(", ")}`, oldest);
  }

  for (const branch of facts.branches) {
    if (branch.unlanded === 0 || branchInUse(branch.name) || openPrs.some((pr) => pr.branch === branch.name)) continue;
    const where = branch.local ? "" : " (only on GitHub)";
    const state = `origin/${branch.name}` === facts.base ? `${count(branch.unlanded, "commit")} not pushed to GitHub` : prFor(branch);
    add("stranded", `Branch \`${branch.name}\`${where}: ${state}${idleOn((s) => s.branchName === branch.name)}`, branch.lastCommitAt);
  }

  for (const worktree of facts.worktrees) {
    const { branch, changedFiles, landed } = worktree;
    if (inUse(worktree)) continue;
    const path = main && worktree.path.startsWith(`${main.path}/`) ? worktree.path.slice(main.path.length + 1) : worktree.path;
    const name = worktree.main ? "Main checkout" : `Worktree \`${path}\``;
    const last = worktree.main ? "" : idleOn((s) => s.worktree === worktree);
    const listed = facts.branches.some((b) => b.name === branch);
    if (changedFiles.length > 0) add("stranded", `${name}: ${count(changedFiles.length, "uncommitted file")}${last}`);
    if (!landed && !branch) add("stranded", `${name}: commits that are not on main and no branch${last}`);
    else if (!landed && !listed && checked("branches")) add("stranded", `${name}: \`${branch}\` shares no history with main${last}`);
    else if (!landed && !listed) add("stranded", `${name}: commits on \`${branch}\` that are not on main${last}`);
    else if (landed && !worktree.main && changedFiles.length === 0) {
      add("canClose", `${name}: clean and merged${sessions ? "" : ", but a session may be using it"}`);
    }
  }

  const keep = facts.worktrees.filter((w) => w.main || !sessions || inUse(w) || !w.landed || w.changedFiles.length > 0);
  const kept = new Set(keep.map((w) => w.branch));
  const merged = facts.branches.filter((b) => b.local && b.unlanded === 0 && !branchInUse(b.name) && !kept.has(b.name));
  if (merged.length > 0) {
    add("canClose", `${count(merged.length, "merged branch", "merged branches")}: ${merged.map((b) => `\`${b.name}\``).join(", ")}`);
  }

  if (facts.stashes.length > 0) {
    const oldest = facts.stashes.map((stash) => day(stash.date)).sort()[0];
    add("stranded", `${count(facts.stashes.length, "stash", "stashes")}, oldest from ${oldest}`);
  }
  for (const bug of facts.knownBugs) {
    const filed = openIssues.some((issue) => `${issue.title}\n${issue.body}`.toLowerCase().includes(bug.title.toLowerCase()));
    const status = checked("issues") ? "Known bug with no issue" : "Known bug, issue not checked";
    if (!filed) add("stranded", `${status}: ${label(bug.title)} (\`${bug.file}:${bug.line}\`)`);
  }

  groups.needsYou.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return groups;
}

export function renderReport(facts, sessions) {
  const missing = [...facts.errors];
  if (!sessions) missing.push("Sessions not checked, so anything listed as stranded or closable may be in use");
  const groups = groupWork(facts, sessions);
  const sections = GROUPS.filter(([key]) => groups[key].length > 0).map(
    ([key, title]) => `**${title}**\n${groups[key].map((item) => `- ${item.text}`).join("\n")}`,
  );
  if (missing.length > 0) sections.unshift(`**Not checked**\n${missing.map((line) => `- ${line}`).join("\n")}`);
  if (sections.length === 0) sections.push("Nothing outstanding.");
  return `${sections.join("\n\n")}\n`;
}
