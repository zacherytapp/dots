#!/usr/bin/env node
/**
 * Digest a Salesforce Apex debug log: completeness, exceptions, final governor limits, and
 * SOQL, DML and callout counts by source line.
 *
 *   node log-digest.ts (--log-id <07L-id> | --number N | --file <path>) [--target-org <alias>] [--json]
 *
 * `--log-id` and `--number` need `--target-org`; they run `sf apex get log ... --output-dir
 * .tmp/logs` (relative to the current directory) and digest the saved files. `--file` parses a
 * local log. Exit 0 on success, 2 for usage errors, 1 when sf or reading the log fails.
 * Repeated counts are leads, not proof of a loop; confirm the execution path in the log.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}
export type Run = (cmd: string, args: string[]) => Result;
export interface Deps {
  run: Run;
  cwd: string;
}
export interface Output {
  code: number;
  stdout: string;
  stderr: string;
}

export interface LimitRow {
  name: string;
  used: number;
  limit: number;
  pct: number;
  flagged: boolean;
}
export interface ErrorEntry {
  event: "EXCEPTION_THROWN" | "FATAL_ERROR";
  lineNumber: number;
  message: string;
  /** Source line from the event's `[n]` field, when present */
  sourceLine: number | null;
  enclosing: string[];
  context: string[];
}
export interface Hotspot {
  kind: "SOQL" | "DML" | "CALLOUT";
  line: number | null;
  frame: string | null;
  count: number;
  sample: string;
}
export interface Digest {
  completeness: {
    executionStarted: boolean;
    executionFinished: boolean;
    entryPoint: string | null;
    warnings: string[];
  };
  errors: ErrorEntry[];
  limits: LimitRow[];
  hotspots: Hotspot[];
}

class UsageError extends Error {}

const EVENT = /^\d{2}:\d{2}:\d{2}\.\d+ \(\d+\)\|([A-Z_]+)(?:\|(.*))?$/;
const SIZE_CAP_BYTES = 20_000_000;
const CONTEXT = 3;
const FLAG_PCT = 80;

const trim = (s: string) => (s.length > 200 ? `${s.slice(0, 200)}...` : s);
const sourceLineOf = (field: string | undefined) => {
  const m = field ? /^\[(\d+)\]$/.exec(field) : null;
  return m ? Number(m[1]) : null;
};

export function parseLimits(text: string): LimitRow[] {
  const lines = text.split("\n");
  let start = -1;
  lines.forEach((l, i) => {
    if (EVENT.exec(l)?.[1] === "CUMULATIVE_LIMIT_USAGE") start = i;
  });
  if (start < 0) return [];
  const rows: LimitRow[] = [];
  let ns = "(default)";
  for (const l of lines.slice(start + 1)) {
    const m = EVENT.exec(l);
    if (m?.[1] === "CUMULATIVE_LIMIT_USAGE_END") break;
    if (m?.[1] === "LIMIT_USAGE_FOR_NS") ns = (m[2] ?? "").split("|")[0] || ns;
    const row = /^\s+(.+?): (\d+) out of (\d+)\s*$/.exec(l);
    if (!row) continue;
    const used = Number(row[2]);
    const limit = Number(row[3]);
    const pct = limit === 0 ? 0 : Math.floor((used / limit) * 100);
    rows.push({
      name: ns === "(default)" ? row[1] : `${ns}: ${row[1]}`,
      used,
      limit,
      pct,
      flagged: pct >= FLAG_PCT,
    });
  }
  return rows;
}

export function digest(text: string, opts: { bytes: number }): Digest {
  const lines = text.split("\n");
  const stack: string[] = [];
  const errors: ErrorEntry[] = [];
  const groups = new Map<string, Hotspot>();
  let started = 0;
  let finished = 0;
  let entryPoint: string | null = null;
  let capped = false;

  const count = (kind: Hotspot["kind"], line: number | null, sample: string) => {
    const frame = stack.at(-1) ?? null;
    const key = `${kind}|${line}|${frame}`;
    const g = groups.get(key);
    if (g) g.count++;
    else groups.set(key, { kind, line, frame, count: 1, sample: trim(sample) });
  };

  lines.forEach((raw, i) => {
    if (raw.includes("MAXIMUM DEBUG LOG SIZE REACHED")) capped = true;
    const m = EVENT.exec(raw);
    if (!m) return;
    const [, event, rest = ""] = m;
    const f = rest.split("|");
    switch (event) {
      case "EXECUTION_STARTED":
        started++;
        break;
      case "EXECUTION_FINISHED":
        finished++;
        break;
      case "CODE_UNIT_STARTED":
        entryPoint ??= f.at(-1) ?? null;
        stack.push(f.at(-1) ?? "");
        break;
      case "METHOD_ENTRY":
        stack.push(f.at(-1) ?? "");
        break;
      case "CODE_UNIT_FINISHED":
      case "METHOD_EXIT":
        stack.pop();
        break;
      case "SOQL_EXECUTE_BEGIN":
        count("SOQL", sourceLineOf(f[0]), f.slice(2).join("|"));
        break;
      case "DML_BEGIN":
        count("DML", sourceLineOf(f[0]), f.slice(1).join(" "));
        break;
      case "CALLOUT_REQUEST":
        count("CALLOUT", sourceLineOf(f[0]), f.slice(1).join("|"));
        break;
      case "EXCEPTION_THROWN":
      case "FATAL_ERROR": {
        const src = sourceLineOf(f[0]);
        errors.push({
          event,
          lineNumber: i + 1,
          sourceLine: src,
          message: (src === null ? f : f.slice(1)).join("|"),
          enclosing: [...stack],
          context: lines.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).map((l) => trim(l)),
        });
        break;
      }
    }
  });

  const warnings: string[] = [];
  if (started === 0) warnings.push("no EXECUTION_STARTED: the start of the log is missing");
  if (finished < started || (started === 0 && finished === 0)) {
    warnings.push("EXECUTION_FINISHED is missing: the log may be truncated");
  }
  if (capped) warnings.push("MAXIMUM DEBUG LOG SIZE REACHED: later events were dropped");
  if (opts.bytes >= SIZE_CAP_BYTES) {
    warnings.push("log is at the ~20 MB size cap: recapture a narrower transaction");
  }

  return {
    completeness: {
      executionStarted: started > 0,
      executionFinished: started > 0 && finished >= started,
      entryPoint,
      warnings,
    },
    errors,
    limits: parseLimits(text),
    hotspots: [...groups.values()].sort((a, b) => b.count - a.count),
  };
}

const MAX_ERRORS = 20;
const MAX_HOTSPOTS = 15;

export function render(d: Digest, label: string): string {
  const out = [`== ${label} ==`, "", "Completeness"];
  const c = d.completeness;
  out.push(
    `  EXECUTION_STARTED: ${c.executionStarted ? "yes" : "NO"}`,
    `  EXECUTION_FINISHED: ${c.executionFinished ? "yes" : "NO"}`,
    `  Entry point: ${c.entryPoint ?? "unknown"}`,
    ...c.warnings.map((w) => `  WARNING: ${w}`),
    "",
    `Errors (${d.errors.length})`,
  );
  if (!d.errors.length) out.push("  none");
  for (const e of d.errors.slice(0, MAX_ERRORS)) {
    out.push(
      `  line ${e.lineNumber} ${e.event}${e.sourceLine === null ? "" : ` [${e.sourceLine}]`}: ${trim(e.message)}`,
      `    in: ${e.enclosing.length ? e.enclosing.join(" > ") : "(no enclosing unit)"}`,
      ...e.context.map((l) => `    | ${l}`),
    );
  }
  if (d.errors.length > MAX_ERRORS) out.push(`  ... ${d.errors.length - MAX_ERRORS} more`);
  out.push("", "Governor limits (last CUMULATIVE_LIMIT_USAGE block)");
  if (!d.limits.length) out.push("  none found");
  for (const r of d.limits) {
    out.push(`  ${r.name}: ${r.used}/${r.limit} (${r.pct}%)${r.flagged ? " FLAGGED >= 80%" : ""}`);
  }
  out.push("", "SOQL / DML / callouts by source line");
  if (!d.hotspots.length) out.push("  none");
  for (const h of d.hotspots.slice(0, MAX_HOTSPOTS)) {
    out.push(`  ${h.count}x ${h.kind} [${h.line ?? "?"}] in ${h.frame ?? "?"}: ${h.sample}`);
  }
  if (d.hotspots.length > MAX_HOTSPOTS) out.push(`  ... ${d.hotspots.length - MAX_HOTSPOTS} more`);
  out.push(
    "",
    "Repeated counts are leads, not proof of a loop; confirm the execution path in the log.",
  );
  return out.join("\n");
}

const LOG_ID = /^07L[A-Za-z0-9]{12,15}$/;
const LOG_DIR = ".tmp/logs";

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) throw new UsageError(`${name} needs a value`);
  return v;
}

const snapshot = (dir: string) =>
  new Map(
    fs.existsSync(dir)
      ? fs.readdirSync(dir).map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs] as const)
      : [],
  );

/** Runs `sf apex get log` and returns the log files it saved. */
function fetchLogs(run: Run, cwd: string, selector: string[], org: string): string[] {
  const dir = path.join(cwd, LOG_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const before = snapshot(dir);
  const args = ["apex", "get", "log", ...selector, "--target-org", org, "--output-dir", LOG_DIR];
  const r = run("sf", args);
  if (r.code !== 0) {
    throw new Error(`sf ${args.join(" ")} failed: ${(r.stderr || r.stdout).trim()}`);
  }
  const after = snapshot(dir);
  const saved = [...after]
    .filter(([f, t]) => before.get(f) !== t)
    .map(([f]) => path.join(dir, f))
    .sort();
  if (!saved.length) throw new Error(`sf saved no log files into ${LOG_DIR}`);
  return saved;
}

const USAGE =
  "usage: log-digest.ts (--log-id <07L-id> | --number N | --file <path>) [--target-org <alias>] [--json]\n";

export function main(argv: string[], deps: Deps): Output {
  try {
    const logId = flagValue(argv, "--log-id");
    const number = flagValue(argv, "--number");
    const file = flagValue(argv, "--file");
    const org = flagValue(argv, "--target-org");
    if ([logId, number, file].filter((v) => v !== undefined).length !== 1) {
      throw new UsageError("pass exactly one of --log-id, --number, --file");
    }
    if (logId !== undefined && !LOG_ID.test(logId)) {
      throw new UsageError(`--log-id must look like 07L..., got ${logId}`);
    }
    if (number !== undefined && !/^[1-9]\d*$/.test(number)) {
      throw new UsageError(`--number must be a positive integer, got ${number}`);
    }
    if (file === undefined && !org) throw new UsageError("--target-org is required to fetch logs");

    const paths =
      file !== undefined
        ? [path.resolve(deps.cwd, file)]
        : fetchLogs(
            deps.run,
            deps.cwd,
            logId !== undefined ? ["--log-id", logId] : ["--number", number as string],
            org as string,
          );
    const digests = paths.map((p) => {
      let text: string;
      try {
        text = fs.readFileSync(p, "utf8");
      } catch (error) {
        throw new Error(`cannot read ${p}: ${(error as Error).message}`);
      }
      return { path: p, digest: digest(text, { bytes: Buffer.byteLength(text) }) };
    });

    const stdout = argv.includes("--json")
      ? JSON.stringify(
          digests.length === 1
            ? digests[0].digest
            : digests.map((d) => ({ path: d.path, ...d.digest })),
          null,
          2,
        )
      : digests.map((d) => render(d.digest, d.path)).join("\n\n");
    return { code: 0, stdout: `${stdout}\n`, stderr: "" };
  } catch (error) {
    if (error instanceof UsageError) {
      return { code: 2, stdout: "", stderr: `log-digest: ${error.message}\n${USAGE}` };
    }
    return { code: 1, stdout: "", stderr: `log-digest: ${(error as Error).message}\n` };
  }
}

const realRun: Run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26 });
  return {
    code: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? r.error?.message ?? "",
  };
};

if (import.meta.main) {
  const r = main(process.argv.slice(2), { run: realRun, cwd: process.cwd() });
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  process.exitCode = r.code;
}
