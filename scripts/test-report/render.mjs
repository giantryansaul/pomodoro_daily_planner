/**
 * Draws the test report: one static HTML page (no JavaScript) and a short Markdown summary for
 * the GitHub Actions run page and the pull request comment.
 */
import { overall } from "./model.mjs";

/** @typedef {import("./model.mjs").Section} Section */
/** @typedef {{ refLabel: string, sha: string, commitUrl?: string, runUrl?: string, generatedAt: string }} Meta */

const STATUS_MARK = { passed: "✓", failed: "✗", skipped: "–", flaky: "↻" };

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatDuration(ms) {
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  return `${minutes} min ${Math.round((ms % 60_000) / 1000)} s`;
}

/** "5 passed · 2 failed · 1 flaky · 2 skipped", leaving out the zeroes (but always saying how many passed). */
function totalsText(totals) {
  const parts = [`${totals.passed} passed`];
  if (totals.failed > 0) parts.push(`${totals.failed} failed`);
  if (totals.flaky > 0) parts.push(`${totals.flaky} flaky`);
  if (totals.skipped > 0) parts.push(`${totals.skipped} skipped`);
  return parts.join(" · ");
}

function formatWhen(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function statusLabel(test) {
  if (test.status === "skipped" && test.note === "fixme") return "skipped · known issue";
  return test.status;
}

function renderTest(test) {
  const error = test.error ? `\n            <pre class="error">${escapeHtml(test.error)}</pre>` : "";
  return `          <li class="test">
            <span class="status status-${test.status}"><span aria-hidden="true">${STATUS_MARK[test.status]}</span> ${escapeHtml(statusLabel(test))}</span>
            <span class="name">${escapeHtml(test.name)}</span>
            <span class="duration">${test.status === "skipped" ? "" : escapeHtml(formatDuration(test.durationMs))}</span>${error}
          </li>`;
}

function renderGroup(group) {
  const heading = group.title ? `\n        <h4>${escapeHtml(group.title)}</h4>` : "";
  return `${heading}
        <ul class="tests">
${group.tests.map(renderTest).join("\n")}
        </ul>`;
}

function renderFile(file) {
  const count = file.groups.reduce((sum, group) => sum + group.tests.length, 0);
  const fileError =
    file.error === undefined
      ? ""
      : `
        <p class="status status-failed"><span aria-hidden="true">${STATUS_MARK.failed}</span> failed outside its tests</p>
        <pre class="error">${escapeHtml(file.error)}</pre>`;
  return `      <section class="file">
        <h3><code>${escapeHtml(file.file)}</code> <span class="count">${count} ${count === 1 ? "test" : "tests"}</span></h3>${fileError}${file.groups.map(renderGroup).join("")}
      </section>`;
}

function renderSection(section, extra = "") {
  const body = section.ran
    ? section.files.map(renderFile).join("\n")
    : `      <p class="did-not-run">These tests did not run. Open the workflow run to see why.</p>`;
  const summary = section.ran ? `${totalsText(section.totals)} · ${escapeHtml(formatDuration(section.totals.durationMs))}` : "did not run";
  return `    <section class="suite" id="${section.kind}">
      <h2>${escapeHtml(section.title)} <span class="summary">${summary}</span></h2>
${extra}${body}
    </section>`;
}

const STYLE = `
    :root { color-scheme: light dark; --bg: #f6f7f9; --panel: #ffffff; --text: #16202e; --muted: #5d6b7e; --line: #dfe4ea;
      --pass: #14734a; --fail: #b3261e; --skip: #5d6b7e; --flaky: #8a5a00; --fail-bg: #fdecea; --accent: #2f56c9; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #10151f; --panel: #171e2b; --text: #e6eaf2; --muted: #98a4b8; --line: #2a3444;
        --pass: #5fd3a0; --fail: #ff8a80; --skip: #98a4b8; --flaky: #f2c166; --fail-bg: #3a1d1c; --accent: #8fabff; }
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    main { max-width: 60rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    a { color: var(--accent); }
    header p { margin: 0.25rem 0; color: var(--muted); }
    h1 { margin: 0 0 0.5rem; font-size: 1.75rem; }
    h2 { margin: 2.5rem 0 0.75rem; font-size: 1.3rem; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.75rem; }
    h3 { margin: 0 0 0.5rem; font-size: 1rem; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.5rem; }
    h4 { margin: 1rem 0 0.25rem; font-size: 0.9rem; color: var(--muted); font-weight: 600; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.875rem; }
    .verdict { display: inline-block; padding: 0.15rem 0.7rem; border-radius: 999px; font-weight: 700; border: 2px solid currentColor; }
    .verdict-passed { color: var(--pass); } .verdict-failed { color: var(--fail); }
    .totals { font-size: 1.1rem; color: var(--text); }
    .summary, .count { font-size: 0.875rem; font-weight: 400; color: var(--muted); }
    .file { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 1rem 1.1rem; margin: 0.75rem 0; }
    .tests { list-style: none; margin: 0; padding: 0; }
    .test { display: grid; grid-template-columns: 11.5rem 1fr auto; gap: 0.75rem; padding: 0.3rem 0; border-top: 1px solid var(--line); }
    .tests .test:first-child { border-top: 0; }
    .status { font-size: 0.875rem; font-weight: 600; white-space: nowrap; }
    .status-passed { color: var(--pass); } .status-failed { color: var(--fail); }
    .status-skipped { color: var(--skip); } .status-flaky { color: var(--flaky); }
    .duration { color: var(--muted); font-size: 0.875rem; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .error { grid-column: 1 / -1; margin: 0.25rem 0 0.5rem; padding: 0.75rem; background: var(--fail-bg); border-radius: 8px; overflow-x: auto; white-space: pre-wrap; }
    .did-not-run { padding: 1rem 1.1rem; border: 1px dashed var(--fail); border-radius: 10px; color: var(--fail); }
    .shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr)); gap: 1rem; margin: 0.75rem 0; }
    .shots figure { margin: 0; } .shots img { width: 100%; height: auto; border: 1px solid var(--line); border-radius: 10px; display: block; }
    .shots figcaption { color: var(--muted); font-size: 0.875rem; margin-top: 0.25rem; }
    @media (max-width: 40rem) { .test { grid-template-columns: 1fr auto; } .status { grid-column: 1 / -1; } }
`;

/**
 * @param {{ meta: Meta, sections: Section[], playwrightReportHref?: string, screenshots?: { light?: string, dark?: string } }} input
 * @returns {string} A complete, self-contained HTML document.
 */
export function renderHtml({ meta, sections, playwrightReportHref, screenshots = {} }) {
  const result = overall(sections);
  const verdict = result.status === "passed" ? "Passed" : "Failed";
  const shortSha = escapeHtml(meta.sha.slice(0, 7));
  const commit = meta.commitUrl ? `<a href="${escapeHtml(meta.commitUrl)}">${shortSha}</a>` : `<code>${shortSha}</code>`;
  const run = meta.runUrl ? ` · <a href="${escapeHtml(meta.runUrl)}">workflow run</a>` : "";

  const shots = [
    screenshots.light && { href: screenshots.light, caption: "Light theme" },
    screenshots.dark && { href: screenshots.dark, caption: "Dark theme" },
  ].filter(Boolean);
  const shotsHtml =
    shots.length === 0
      ? ""
      : `      <div class="shots">
${shots
  .map(
    (shot) => `        <figure>
          <a href="${escapeHtml(shot.href)}"><img src="${escapeHtml(shot.href)}" alt="Pom Day, ${escapeHtml(shot.caption.toLowerCase())}"></a>
          <figcaption>${escapeHtml(shot.caption)}: what the README shows once this is on main</figcaption>
        </figure>`,
  )
  .join("\n")}
      </div>
`;
  const playwrightLink = playwrightReportHref
    ? `      <p><a href="${escapeHtml(playwrightReportHref)}">Open the full Playwright report</a> for each test's steps, and screenshots and traces of failures.</p>
`
    : "";

  const body = sections
    .map((section) => {
      if (section.kind === "browser") return renderSection(section, playwrightLink);
      if (section.kind === "screenshot") return renderSection(section, shotsHtml);
      return renderSection(section);
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Pom Day test report: ${escapeHtml(meta.refLabel)} (${verdict.toLowerCase()})</title>
  <style>${STYLE}  </style>
</head>
<body>
  <main>
    <header>
      <h1>Pom Day test report</h1>
      <p><span class="verdict verdict-${result.status}">${verdict}</span> <span class="totals">${totalsText(result.totals)}</span></p>
      <p>${escapeHtml(meta.refLabel)} at ${commit} · ${escapeHtml(formatWhen(meta.generatedAt))}${run}</p>
    </header>
${body}
  </main>
</body>
</html>
`;
}

/**
 * Text from test names goes into GitHub comments, where raw text would be read as Markdown and HTML:
 * `<tags>` vanish, `<!--` hides everything after it, `@name` pings a person. A code span shows it as typed.
 */
function codeSpan(text) {
  return `\`${String(text).replaceAll("`", "'").replace(/\s+/g, " ")}\``;
}

/**
 * @param {{ meta: Meta, sections: Section[], reportUrl?: string }} input
 * @returns {string} Markdown for the Actions run summary and the pull request comment.
 */
export function renderMarkdown({ meta, sections, reportUrl }) {
  const result = overall(sections);
  const lines = [
    `### ${result.status === "passed" ? "✅ Passed" : "❌ Failed"}: ${totalsText(result.totals)}`,
    "",
    `${meta.refLabel} at \`${meta.sha.slice(0, 7)}\``,
    "",
    "| Suite | Result | Time |",
    "| --- | --- | --- |",
    ...sections.map((section) =>
      section.ran
        ? `| ${section.title} | ${totalsText(section.totals)} | ${formatDuration(section.totals.durationMs)} |`
        : `| ${section.title} | did not run | |`,
    ),
  ];

  const failures = sections.flatMap((section) =>
    section.files.flatMap((file) => [
      ...(file.error === undefined ? [] : [`- ${codeSpan(file.file)} did not run cleanly`]),
      ...file.groups.flatMap((group) =>
        group.tests.filter((test) => test.status === "failed").map((test) => `- ${codeSpan(file.file)} › ${codeSpan(test.name)}`),
      ),
    ]),
  );
  if (failures.length > 0) lines.push("", "**Failed tests**", "", ...failures);
  if (reportUrl) lines.push("", `[Open the full test report](${reportUrl})`);
  return `${lines.join("\n")}\n`;
}
