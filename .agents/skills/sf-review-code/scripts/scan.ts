#!/usr/bin/env node
/**
 * List Salesforce review candidates on the lines a change adds since `<base>` (committed,
 * uncommitted and untracked). Each candidate is a lead to trace, not a finding.
 *
 *   node scan.ts <base> [--repo <path>] [--json]
 *
 * Prints `path:line  rule  code` per candidate, then what to trace for each rule that hit.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface Candidate {
  path: string;
  line: number;
  rule: string;
  text: string;
}
interface Rule {
  id: string;
  files: RegExp;
  pattern: RegExp;
  unless?: RegExp;
  trace: string;
}

const APEX = /\.(cls|trigger)$/;
const LWC_JS = /\/lwc\/.+\.js$/;
const CODE = /\.(cls|trigger|js)$/;

export const RULES: Rule[] = [
  {
    id: "system-assert",
    files: APEX,
    pattern: /\bSystem\s*\.\s*assert(?:Equals|NotEquals)?\s*\(/,
    trace: "an added legacy assertion is a blocker; use the Assert class (sf-rules Tests)",
  },
  {
    id: "soql",
    files: APEX,
    pattern: /\[\s*select\b/i,
    trace:
      "runs inside a per-record loop or a method a loop calls? user mode on a user-facing read?",
  },
  {
    id: "dml",
    files: APEX,
    pattern:
      /^\s*(?:insert|update|upsert|delete|undelete|merge)\s+[\w(]|\bDatabase\.(?:insert|update|upsert|delete|undelete|merge)\s*\(/i,
    trace:
      "inside a per-record loop? user mode at a user boundary? partial-success results handled?",
  },
  {
    id: "dynamic-soql",
    files: APEX,
    pattern: /\bDatabase\.(?:query|countQuery|getQueryLocator)\s*\(\s*[^'[]/,
    trace: "is every input bound or allowlisted? (Database.queryWithBinds binds by name)",
  },
  {
    id: "callout",
    files: APEX,
    pattern: /\bnew\s+Http(?:Request)?\s*\(/,
    trace: "inside a loop or after uncommitted DML? Named Credential endpoint? mocked in tests?",
  },
  {
    id: "no-sharing-keyword",
    files: /\.cls$/,
    pattern: /^\s*(?:global|public)\s+(?:(?:virtual|abstract)\s+)*class\s+\w+/i,
    unless: /\b(?:with|without|inherited)\s+sharing\b/i,
    trace: "an entry point (controller, invocable, REST, batch) must declare its sharing",
  },
  {
    id: "without-sharing",
    files: /\.cls$/,
    pattern: /\bwithout\s+sharing\b/i,
    trace: "needs a stated reason and must not expose records to a user boundary",
  },
  {
    id: "hardcoded-id",
    files: CODE,
    pattern: /['"][a-zA-Z0-9]{3}[0-9][a-zA-Z0-9]{11}(?:[a-zA-Z0-9]{3})?['"]/,
    trace: "a record or org ID differs per org; query it, or use Custom Metadata",
  },
  {
    id: "hardcoded-url",
    files: APEX,
    pattern: /https?:\/\//,
    trace: "endpoints belong in Named Credentials; other URLs in Custom Metadata or Labels",
  },
  {
    id: "secret",
    files: CODE,
    pattern: /\b(?:password|passwd|secret|api[_-]?key|token)\b\s*[:=]\s*['"]/i,
    trace: "a credential in source; move it to a Named Credential or protected setting",
  },
  {
    id: "see-all-data",
    files: APEX,
    pattern: /SeeAllData\s*=\s*true/i,
    trace:
      "tests create their own data unless a platform-only dependency forces it (sf-rules Tests)",
  },
  {
    id: "static-boolean",
    files: APEX,
    pattern: /\bstatic\s+Boolean\b/i,
    trace: "a recursion guard? it skips later bulk chunks; key it by record (sf-rules Recursion)",
  },
  {
    id: "inner-html",
    files: LWC_JS,
    pattern: /\.innerHTML\s*=/,
    trace: "XSS: render through the template, or sanitize what is assigned",
  },
];

const FLOW = /\.flow-meta\.xml$/;
const FLOW_DML = /<(recordCreates|recordUpdates|recordDeletes|actionCalls)>[\s\S]*?<\/\1>/g;
const FLOW_TRACE = "a DML or action element without a fault path fails the whole interview";

/** Added lines per file in a `git diff -U0` patch. */
export function addedLines(patch: string): Map<string, { line: number; text: string }[]> {
  const files = new Map<string, { line: number; text: string }[]>();
  let current: { line: number; text: string }[] | null = null;
  let next = 0;
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("+++ ")) {
      const name = raw.slice(4);
      current = name === "/dev/null" ? null : [];
      if (current) files.set(name.replace(/^b\//, ""), current);
    } else if (raw.startsWith("@@")) {
      next = Number(raw.match(/\+(\d+)/)?.[1] ?? 0);
    } else if (current && raw.startsWith("+")) {
      current.push({ line: next++, text: raw.slice(1) });
    } else if (current && raw.startsWith(" ")) {
      next++;
    }
  }
  return files;
}

/** Candidates on added lines, plus Flow elements without a fault connector in changed Flows. */
export function scan(
  changes: Map<string, { line: number; text: string }[]>,
  read: (file: string) => string | null,
): Candidate[] {
  const found: Candidate[] = [];
  for (const [file, lines] of changes) {
    for (const rule of RULES.filter((r) => r.files.test(file))) {
      for (const { line, text } of lines) {
        if (/^\s*(\/\/|\*|\/\*)/.test(text)) continue;
        if (rule.pattern.test(text) && !rule.unless?.test(text)) {
          found.push({ path: file, line, rule: rule.id, text: text.trim() });
        }
      }
    }
    const content = FLOW.test(file) && lines.length ? read(file) : null;
    for (const m of content?.matchAll(FLOW_DML) ?? []) {
      if (m[0].includes("<faultConnector>")) continue;
      const line = content!.slice(0, m.index).split("\n").length;
      found.push({ path: file, line, rule: "flow-no-fault", text: `<${m[1]}>` });
    }
  }
  return found.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
}

export function report(candidates: Candidate[]): string {
  if (!candidates.length) return "no candidates";
  const width = Math.max(...candidates.map((c) => `${c.path}:${c.line}`.length));
  const rows = candidates.map(
    (c) => `${`${c.path}:${c.line}`.padEnd(width)}  ${c.rule.padEnd(18)}  ${c.text.slice(0, 120)}`,
  );
  const hit = new Set(candidates.map((c) => c.rule));
  const traces = [...RULES.map((r) => [r.id, r.trace]), ["flow-no-fault", FLOW_TRACE]]
    .filter(([id]) => hit.has(id))
    .map(([id, trace]) => `  ${id}: ${trace}`);
  return [...rows, "", "Trace each candidate before recording it:", ...traces].join("\n");
}

function git(repo: string, args: string[]): string {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.trim()}`);
  return r.stdout;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args.splice(i, 2)[1] : undefined;
  };
  const repo = path.resolve(flag("--repo") ?? ".");
  const json = args.includes("--json");
  const base = args.filter((a) => a !== "--json")[0];
  try {
    if (!base) throw new Error("usage: scan.ts <base> [--repo <path>] [--json]");
    const mergeBase = git(repo, ["merge-base", base, "HEAD"]).trim();
    const changes = addedLines(
      git(repo, ["diff", "-U0", "--no-color", "--no-ext-diff", mergeBase]),
    );
    for (const file of git(repo, ["ls-files", "--others", "--exclude-standard"]).split("\n")) {
      if (!file) continue;
      const text = fs.readFileSync(path.join(repo, file), "utf8");
      changes.set(
        file,
        text.split("\n").map((t, i) => ({ line: i + 1, text: t })),
      );
    }
    const read = (file: string) => {
      try {
        return fs.readFileSync(path.join(repo, file), "utf8");
      } catch {
        return null;
      }
    };
    const candidates = scan(changes, read);
    console.log(json ? JSON.stringify(candidates, null, 2) : report(candidates));
  } catch (error) {
    console.error(`scan: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
