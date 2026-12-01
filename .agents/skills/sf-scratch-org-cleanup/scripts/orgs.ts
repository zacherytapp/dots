#!/usr/bin/env node
/**
 * Inventory and delete Salesforce scratch orgs conservatively.
 *
 *   node orgs.ts inventory [--json] [--recent-days N] [--remote <name>]
 *   node orgs.ts delete <alias-or-username>[=<orgId>]...
 *
 * `inventory` prints a markdown table (or `--json` rows) classified by the scoring rubric: keep,
 * candidate after review, or expired candidate. It never fetches; the alias-to-branch check uses
 * the refs already local. `delete` validates every target against a fresh org list first and
 * aborts the whole batch (exit 2, nothing deleted) if any target is unknown, not a scratch org,
 * the default org, or has a different orgId than the `=<orgId>` it was given. Deletion failures
 * are reported per target and exit 1. Usage errors exit 2. Tokens never leave the org list.
 */

import { spawnSync } from "node:child_process";

export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}
export type Run = (cmd: string, args: string[]) => Result;
export interface Deps {
  run: Run;
  now: Date;
}
export interface Output {
  code: number;
  stdout: string;
  stderr: string;
}

export type Recommendation = "keep" | "candidate after review" | "expired candidate";
export type BranchState = "merged" | "unmerged" | "unknown";

export interface OrgRow {
  alias: string | null;
  username: string;
  orgId: string;
  status: string;
  createdDate: string | null;
  expirationDate: string | null;
  ageDays: number | null;
  /** Days since `lastUsed`; null means unknown, never idle */
  lastUsedDays: number | null;
  expired: boolean;
  isDefault: boolean;
  devHubUsername: string | null;
  branch: BranchState;
  defaultBranch: string | null;
  recommendation: Recommendation;
  evidence: string[];
}

interface RawOrg {
  alias?: string;
  username: string;
  orgId: string;
  status?: string;
  createdDate?: string;
  expirationDate?: string;
  lastUsed?: string;
  isDefaultUsername?: boolean;
  devHubUsername?: string;
}

class UsageError extends Error {}

const DAY = 86_400_000;

function listAll(run: Run): Record<string, RawOrg[]> {
  const r = run("sf", ["org", "list", "--all", "--json"]);
  try {
    return (JSON.parse(r.stdout) as { result?: Record<string, RawOrg[]> }).result ?? {};
  } catch {
    throw new Error(`sf org list --all --json failed: ${r.stderr.trim() || "unparseable output"}`);
  }
}

const listScratch = (run: Run): RawOrg[] => listAll(run).scratchOrgs ?? [];

function daysSince(iso: string | undefined, now: Date): number | null {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? null : Math.floor((now.getTime() - t) / DAY);
}

/** The remote to compare against: the requested one, else upstream, origin, or the only remote. */
function pickRemote(run: Run, requested?: string): string | null {
  if (requested) return requested;
  const r = run("git", ["remote"]);
  if (r.code !== 0) return null;
  const remotes = r.stdout.split("\n").filter(Boolean);
  for (const name of ["upstream", "origin"]) if (remotes.includes(name)) return name;
  return remotes.length === 1 ? remotes[0] : null;
}

function defaultBranchOf(run: Run, remote: string): string | null {
  const sym = run("git", ["symbolic-ref", `refs/remotes/${remote}/HEAD`]);
  const fromSym = sym.code === 0 && sym.stdout.trim().replace(`refs/remotes/${remote}/`, "");
  if (fromSym) return fromSym;
  const ls = run("git", ["ls-remote", "--symref", remote, "HEAD"]);
  const m = ls.code === 0 ? /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(ls.stdout) : null;
  return m ? m[1] : null;
}

interface Repo {
  remote: string;
  defaultBranch: string;
}

function repoContext(run: Run, requested?: string): Repo | null {
  const remote = pickRemote(run, requested);
  const defaultBranch = remote && defaultBranchOf(run, remote);
  if (!remote || !defaultBranch) return null;
  const tip = run("git", [
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/remotes/${remote}/${defaultBranch}`,
  ]);
  return tip.code === 0 ? { remote, defaultBranch } : null;
}

/** Whether every local and remote-tracking branch named exactly `alias` is merged. */
function branchState(run: Run, repo: Repo | null, alias: string | null): BranchState {
  if (!repo || !alias) return "unknown";
  const target = `${repo.remote}/${repo.defaultBranch}`;
  const states: BranchState[] = [];
  for (const ref of [`refs/heads/${alias}`, `refs/remotes/${repo.remote}/${alias}`]) {
    const tip = run("git", ["rev-parse", "--verify", "--quiet", ref]);
    if (tip.code !== 0) continue;
    const anc = run("git", ["merge-base", "--is-ancestor", tip.stdout.trim(), target]);
    states.push(anc.code === 0 ? "merged" : anc.code === 1 ? "unmerged" : "unknown");
  }
  if (states.includes("unmerged")) return "unmerged";
  if (states.includes("unknown") || states.length === 0) return "unknown";
  return "merged";
}

export function inventory(
  run: Run,
  opts: { recentDays: number; remote?: string; now: Date },
): OrgRow[] {
  const { recentDays, now } = opts;
  const orgs = listScratch(run);
  const repo = orgs.length ? repoContext(run, opts.remote) : null;
  return orgs.map((o): OrgRow => {
    const alias = o.alias || null;
    const ageDays = daysSince(o.createdDate, now);
    const lastUsedDays = daysSince(o.lastUsed, now);
    const exp = o.expirationDate ? Date.parse(o.expirationDate) : NaN;
    const expired = o.status === "Expired" || (!Number.isNaN(exp) && exp < now.getTime());
    const isDefault = Boolean(o.isDefaultUsername);
    const branch = expired ? "unknown" : branchState(run, repo, alias);
    const evidence: string[] = [];
    const keep = (reason: string): Recommendation => {
      evidence.push(reason);
      return "keep";
    };

    let recommendation: Recommendation;
    if (isDefault) recommendation = keep("current default org");
    else if (expired) {
      evidence.push("expired");
      recommendation = "expired candidate";
    } else if (lastUsedDays !== null && lastUsedDays < recentDays) {
      recommendation = keep(`used ${lastUsedDays}d ago`);
    } else if (ageDays === null || ageDays < recentDays) {
      recommendation = keep(ageDays === null ? "creation date unknown" : `created ${ageDays}d ago`);
    } else if (lastUsedDays === null) {
      recommendation = keep("last use unknown, not treated as idle");
    } else if (branch === "merged") {
      evidence.push(`branch ${alias} merged into ${repo?.remote}/${repo?.defaultBranch}`);
      evidence.push(`last used ${lastUsedDays}d ago`);
      recommendation = "candidate after review";
    } else if (branch === "unmerged") {
      recommendation = keep(
        `branch ${alias} not merged into ${repo?.remote}/${repo?.defaultBranch}`,
      );
    } else {
      recommendation = keep(
        repo ? `no branch named ${alias ?? "(no alias)"}` : "default branch or repo unknown",
      );
    }
    if (lastUsedDays === null && !evidence.some((e) => e.includes("last use unknown"))) {
      evidence.push("last use unknown");
    }

    return {
      alias,
      username: o.username,
      orgId: o.orgId,
      status: o.status ?? "unknown",
      createdDate: o.createdDate ?? null,
      expirationDate: o.expirationDate ?? null,
      ageDays,
      lastUsedDays,
      expired,
      isDefault,
      devHubUsername: o.devHubUsername ?? null,
      branch,
      defaultBranch: repo ? `${repo.remote}/${repo.defaultBranch}` : null,
      recommendation,
      evidence,
    };
  });
}

const cell = (s: string) => s.replace(/\|/g, "\\|");

export function renderTable(rows: OrgRow[]): string {
  const lines = [
    "| # | Alias / Username | Age | Status | Last used | Default | Recommendation | Evidence and unknowns |",
    "| - | - | - | - | - | - | - | - |",
    ...rows.map((r, i) =>
      [
        i + 1,
        cell(r.alias ? `${r.alias} / ${r.username}` : r.username),
        r.ageDays === null ? "unknown" : `${r.ageDays}d`,
        r.status,
        r.lastUsedDays === null ? "unknown" : `${r.lastUsedDays}d ago`,
        r.isDefault ? "yes" : "no",
        r.recommendation,
        cell(r.evidence.join("; ")),
      ].reduce<string>((acc, c) => `${acc} ${c} |`, "|"),
    ),
  ];
  const n = (k: Recommendation) => rows.filter((r) => r.recommendation === k).length;
  lines.push(
    "",
    `${rows.length} scratch orgs — ${n("keep")} keep, ${n("candidate after review")} candidates after review, ${n("expired candidate")} expired candidates.`,
  );
  return lines.join("\n");
}

const ORG_ID = /^(.+)=(00D[A-Za-z0-9]{12,15})$/;

/** Returns refusal messages for every target that may not be deleted; empty means all clear. */
function validate(run: Run, targets: string[]): { refusals: string[]; names: string[] } {
  const all = listAll(run);
  const scratch = all.scratchOrgs ?? [];
  const others = Object.entries(all)
    .filter(([k]) => k !== "scratchOrgs")
    .flatMap(([, v]) => v);
  const refusals: string[] = [];
  const names: string[] = [];
  for (const raw of targets) {
    const m = ORG_ID.exec(raw);
    const name = m ? m[1] : raw;
    const expectId = m?.[2];
    names.push(name);
    const org = scratch.find((o) => o.alias === name || o.username === name);
    if (!org) {
      const other = others.some((o) => o.alias === name || o.username === name);
      refusals.push(
        other ? `${name}: not a scratch org` : `${name}: not found in the authorized orgs`,
      );
    } else if (org.isDefaultUsername) {
      refusals.push(`${name}: is the current default org; change the default yourself first`);
    } else if (expectId && org.orgId !== expectId) {
      refusals.push(`${name}: identity changed (expected ${expectId}, found ${org.orgId})`);
    }
  }
  return { refusals, names };
}

export function deleteOrgs(run: Run, targets: string[]): Output {
  const { refusals, names } = validate(run, targets);
  if (refusals.length) {
    return {
      code: 2,
      stdout: "",
      stderr: `refusing the whole batch, nothing deleted:\n${refusals.map((r) => `  ${r}`).join("\n")}\n`,
    };
  }
  const results = names.map((target) => {
    const r = run("sf", [
      "org",
      "delete",
      "scratch",
      "--target-org",
      target,
      "--no-prompt",
      "--json",
    ]);
    let detail: unknown = null;
    try {
      detail = JSON.parse(r.stdout);
    } catch {
      detail = { raw: r.stdout.trim(), error: r.stderr.trim() };
    }
    return { target, ok: r.code === 0, result: detail };
  });
  const remaining = listScratch(run).length;
  return {
    code: results.every((r) => r.ok) ? 0 : 1,
    stdout: `${JSON.stringify({ results, remaining }, null, 2)}\n`,
    stderr: "",
  };
}

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) throw new UsageError(`${name} needs a value`);
  return v;
}

const USAGE =
  "usage: orgs.ts inventory [--json] [--recent-days N] [--remote <name>]\n       orgs.ts delete <alias-or-username>[=<orgId>]...\n";

export function main(argv: string[], deps: Deps): Output {
  const [command, ...args] = argv;
  try {
    if (command === "inventory") {
      const days = flagValue(args, "--recent-days") ?? "7";
      const recentDays = Number(days);
      if (!Number.isFinite(recentDays) || recentDays < 0) {
        throw new UsageError(`--recent-days must be a non-negative number, got ${days}`);
      }
      const rows = inventory(deps.run, {
        recentDays,
        remote: flagValue(args, "--remote"),
        now: deps.now,
      });
      const body = args.includes("--json") ? JSON.stringify(rows, null, 2) : renderTable(rows);
      return { code: 0, stdout: `${body}\n`, stderr: "" };
    }
    if (command === "delete") {
      if (args.length === 0) throw new UsageError("delete needs at least one target");
      return deleteOrgs(deps.run, args);
    }
    throw new UsageError("unknown or missing command");
  } catch (error) {
    if (error instanceof UsageError) {
      return { code: 2, stdout: "", stderr: `orgs: ${error.message}\n${USAGE}` };
    }
    return { code: 1, stdout: "", stderr: `orgs: ${(error as Error).message}\n` };
  }
}

const realRun: Run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28 });
  return {
    code: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? r.error?.message ?? "",
  };
};

if (import.meta.main) {
  const r = main(process.argv.slice(2), { run: realRun, now: new Date() });
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  process.exitCode = r.code;
}
