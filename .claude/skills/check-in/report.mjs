/**
 * Turns the facts from `facts.mjs` and the app's sessions into one grouped report. Pure: reads and
 * changes nothing. Each piece of work is listed once, under the thing that moves it forward.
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
const ASKS = {
  needs_input: "is waiting for your answer",
  failed: "stopped with an error",
  unread: "finished, not read yet",
};

const day = (iso) => String(iso ?? "").slice(0, 10);
const count = (n, noun, plural = `${noun}s`) => `${n} ${n === 1 ? noun : plural}`;
const label = (text) => text.replace(/\s+/g, " ").replace(/[[\]]/g, "\\$&");
const issueLink = (issue) => `[#${issue.number} ${label(issue.title)}](${issue.url})`;
const prLink = (pr) => `[PR ${pr.number}: ${label(pr.title)}](${pr.url})`;
const sessionLink = (session) => `[${label(session.title)}](#${session.id})`;

/** Adds the worktree, PR and issue each session belongs to. */
function linkSessions(facts, sessions) {
  const byDepth = [...facts.worktrees].sort((a, b) => b.path.length - a.path.length);
  return sessions.map((session) => {
    // Worktrees sit inside the main checkout, so the deepest match is the session's own.
    const worktree = byDepth.find(({ path }) => session.cwd === path || session.cwd?.startsWith(`${path}/`));
    const own = worktree && !worktree.main ? worktree : undefined;
    const branch = session.branch ?? own?.branch;
    const namedPr = facts.prs.find((pr) => pr.number === session.pr);
    const pr = namedPr ?? newestFor(facts.prs, branch);

    const fromTitle = Number(/^#(\d+)\b/.exec(session.title)?.[1]);
    const number = fromTitle || namedPr?.closes[0] || issueFromBranch(branch ?? "");
    const issue = facts.issues.find((i) => i.number === number);
    return { ...session, worktree, own, branch, pr, issue, active: session.state === "working" };
  });
}

/** The open pull request for a branch, else its newest. */
function newestFor(prs, branch) {
  const own = prs.filter((pr) => branch && pr.branch === branch).sort((a, b) => b.number - a.number);
  return own.find((pr) => pr.state === "OPEN") ?? own[0];
}

const isUnfinished = (worktree) => Boolean(worktree) && (worktree.changedFiles.length > 0 || !worktree.landed);

export function groupWork(facts, sessions) {
  const groups = Object.fromEntries(GROUPS.map(([key]) => [key, []]));
  const add = (group, text, at) => groups[group].push({ text, at: at ?? "" });
  const shownWithSession = new Set();

  const linked = linkSessions(facts, sessions ?? []);
  const active = linked.filter((session) => session.active);
  const openPrs = facts.prs.filter((pr) => pr.state === "OPEN");
  const openIssues = facts.issues.filter((issue) => issue.state === "OPEN");
  const hasOpenPr = (branch) => openPrs.some((pr) => pr.branch === branch);
  const main = facts.worktrees.find((w) => w.main);
  // The session running this check-in is not in the list, so its own worktree counts as in use.
  const inUse = (w) => (w.current && !w.main) || active.some((s) => s.worktree === w);
  const branchInUse = (name) =>
    active.some((s) => s.branch === name) || facts.worktrees.some((w) => w.branch === name && inUse(w) && !w.main);
  const lastSession = (test) => {
    const session = linked.filter(test).sort((a, b) => String(b.lastActivityAt).localeCompare(String(a.lastActivityAt)))[0];
    return session ? `, last session ${sessionLink(session)}` : "";
  };

  for (const pr of openPrs) {
    if (active.some((s) => s.pr === pr)) continue; // Listed with its session.
    if (pr.draft) add("stranded", `${prLink(pr)} is a draft with no running session`, pr.createdAt);
    else if (pr.conflicting) add("needsYou", `${prLink(pr)} conflicts with main, and no session is on it`, pr.createdAt);
    else if (pr.checks === "failing") add("needsYou", `${prLink(pr)} has failing checks, and no session is on it`, pr.createdAt);
    else if (pr.checks === "pending") add("running", `${prLink(pr)}: checks are running`, pr.createdAt);
    else add("needsYou", `${prLink(pr)} is ready to merge${pr.checks === "none" ? " (it has no checks)" : ""}`, pr.createdAt);
  }

  for (const session of linked) {
    const at = session.lastActivityAt;
    if (session.active) {
      shownWithSession.add(session.issue);
      const parts = [sessionLink(session)];
      if (session.issue) parts.push(`for ${issueLink(session.issue)}`);
      if (session.pr?.state === "OPEN") parts.push(`on ${prLink(session.pr)}`);
      const changed = session.worktree?.changedFiles.length;
      if (changed) parts.push(`with ${count(changed, "uncommitted file")} in its checkout`);
      add("running", parts.join(", "), at);
    } else if (ASKS[session.state]) {
      shownWithSession.add(session.issue);
      add("needsYou", `${sessionLink(session)} ${ASKS[session.state]}`, at);
    } else if (session.pr?.state === "OPEN" || isUnfinished(session.own)) {
      continue; // Listed with its pull request, worktree or branch.
    } else if (session.pr) {
      add("canClose", `${sessionLink(session)}: PR ${session.pr.number} ${session.pr.state === "MERGED" ? "merged" : "closed"}`, at);
    } else if (session.issue?.state === "OPEN") {
      shownWithSession.add(session.issue);
      add("stranded", `${sessionLink(session)} is idle, but issue ${session.issue.number} is still open`, at);
    } else if (session.issue) {
      add("canClose", `${sessionLink(session)}: issue ${session.issue.number} is closed`, at);
    } else {
      add("canClose", `${sessionLink(session)}: no PR or issue, idle since ${day(at)}`, at);
    }
  }

  const here = issueFromBranch(facts.worktrees.find((w) => w.current && !w.main)?.branch ?? "");
  const toTriage = [];
  for (const issue of openIssues) {
    const state = issue.labels.includes("needs-triage") ? undefined : ISSUE_STATES.find((name) => issue.labels.includes(name));
    if (state === "needs-info") add("needsYou", `${issueLink(issue)} is waiting for an answer`, issue.createdAt);
    else if (state === "ready-for-human") add("needsYou", `${issueLink(issue)} needs a person`, issue.createdAt);
    else if (issue.number === here) add("running", `${issueLink(issue)}, in this session`, issue.createdAt);
    else if (shownWithSession.has(issue) || openPrs.some((pr) => pr.closes.includes(issue.number))) continue;
    else if (!state) toTriage.push(issue);
    else if (issue.blockedBy.length > 0) {
      add("blocked", `${issueLink(issue)}, waiting on ${issue.blockedBy.map((n) => `#${n}`).join(", ")}`, issue.createdAt);
    } else {
      const started = facts.branches.find((b) => b.issue === issue.number && b.unlanded > 0);
      add("ready", `${issueLink(issue)}${started ? `, with work already on \`${started.name}\`` : ""}`, issue.createdAt);
    }
  }
  if (toTriage.length > 0) {
    const oldest = toTriage.map((issue) => issue.createdAt).sort()[0];
    add("needsYou", `${count(toTriage.length, "issue")} to triage: ${toTriage.map(issueLink).join(", ")}`, oldest);
  }

  for (const branch of facts.branches) {
    if (branch.unlanded === 0 || hasOpenPr(branch.name) || branchInUse(branch.name)) continue;
    const commits = count(branch.unlanded, "commit");
    const pr = newestFor(facts.prs, branch.name);
    let state = `${commits} not on main, no PR`;
    if (pr?.state === "MERGED") state = `${commits} added after PR ${pr.number} merged`;
    if (pr?.state === "CLOSED") state = `${commits} not on main, and PR ${pr.number} was closed without merging`;
    const where = branch.local ? "" : " (only on GitHub)";
    add("stranded", `Branch \`${branch.name}\`${where}: ${state}${lastSession((s) => s.branch === branch.name)}`, branch.lastCommitAt);
  }
  const checkedOut = new Set(facts.worktrees.filter((w) => w.main || inUse(w) || isUnfinished(w)).map((w) => w.branch));
  const landed = facts.branches.filter((b) => b.local && b.unlanded === 0 && !checkedOut.has(b.name));
  if (landed.length > 0) {
    add("canClose", `${count(landed.length, "merged branch", "merged branches")}: ${landed.map((b) => `\`${b.name}\``).join(", ")}`);
  }

  for (const worktree of facts.worktrees) {
    if (inUse(worktree)) continue;
    const path = main && worktree.path.startsWith(`${main.path}/`) ? worktree.path.slice(main.path.length + 1) : worktree.path;
    const last = worktree.main ? "" : lastSession((s) => s.worktree === worktree);
    if (worktree.changedFiles.length > 0) {
      const name = worktree.main ? "Main checkout" : `Worktree \`${path}\``;
      add("stranded", `${name}: ${count(worktree.changedFiles.length, "uncommitted file")}${last}`);
    } else if (worktree.main) {
      continue;
    } else if (worktree.landed) {
      add("canClose", `Worktree \`${path}\`: clean and merged`);
    } else if (!worktree.branch) {
      add("stranded", `Worktree \`${path}\`: commits that are not on main and no branch${last}`);
    }
  }

  if (facts.stashes.length > 0) {
    const oldest = facts.stashes.map((stash) => day(stash.date)).sort()[0];
    add("stranded", `${count(facts.stashes.length, "stash", "stashes")}, oldest from ${oldest}`);
  }
  for (const bug of facts.knownBugs) {
    const named = openIssues.some((issue) => `${issue.title}\n${issue.body}`.toLowerCase().includes(bug.title.toLowerCase()));
    if (!named) add("stranded", `Known bug with no issue: ${label(bug.title)} (\`${bug.file}:${bug.line}\`)`);
  }

  groups.needsYou.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return groups;
}

export function renderReport(facts, sessions) {
  const missing = [...facts.errors];
  if (!sessions) missing.push("Sessions not checked, so work listed as stranded may still be running");
  const groups = groupWork(facts, sessions);
  const sections = GROUPS.filter(([key]) => groups[key].length > 0).map(
    ([key, title]) => `**${title}**\n${groups[key].map((item) => `- ${item.text}`).join("\n")}`,
  );
  if (missing.length > 0) sections.unshift(`**Not checked**\n${missing.map((line) => `- ${line}`).join("\n")}`);
  if (sections.length === 0) sections.push("Nothing outstanding.");
  return `${sections.join("\n\n")}\n`;
}
