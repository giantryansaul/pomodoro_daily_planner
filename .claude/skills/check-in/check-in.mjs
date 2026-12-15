#!/usr/bin/env node
/**
 * Prints what is outstanding in this repo, grouped by what moves it forward.
 *
 *   node .claude/skills/check-in/check-in.mjs [--sessions <file>] [--json]
 *
 * --sessions  JSON array of this repo's Claude sessions:
 *             { id, title, state, cwd, branch?, pr?, lastActivityAt }. Use "-" for stdin. Without it
 *             the report says sessions were not checked.
 * --json      Print the collected facts instead of the report.
 *
 * Reads only, apart from a `git fetch`. Exits 0 even when a source could not be read; the report
 * says which.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { collectFacts } from "./facts.mjs";
import { renderReport } from "./report.mjs";

const { values } = parseArgs({ options: { sessions: { type: "string" }, json: { type: "boolean" } } });
const sessions = values.sessions ? JSON.parse(readFileSync(values.sessions === "-" ? 0 : values.sessions, "utf8")) : null;
const facts = collectFacts({ cwd: process.cwd() });
console.log(values.json ? JSON.stringify(facts, null, 2) : renderReport(facts, sessions));
