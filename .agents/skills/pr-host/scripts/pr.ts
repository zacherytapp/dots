#!/usr/bin/env node
/**
 * One interface to a pull request on GitHub (`gh`) or Forgejo/Gitea (`gt`), with the CLI chosen
 * by the remote's host rather than by what is installed. Prints JSON (or a URL for `comment` and
 * `create`).
 *
 *   node pr.ts base [--remote <name>]
 *   node pr.ts context [PR] [--remote <name>]
 *   node pr.ts checks [PR] [--wait] [--sha <sha>] [--remote <name>]
 *   node pr.ts comment --marker <m> --body-file <f> [PR | --issue <n>] [--remote <name>]
 *   node pr.ts review --marker <m> --body-file <f> [--comments-file <f>] [--request-changes] [PR]
 *   node pr.ts reviews [PR] [--out <dir>] [--remote <name>]
 *   node pr.ts resolve <thread-id>... [--pr <PR>] [--remote <name>]
 *   node pr.ts merge [PR] --method squash|merge|rebase --sha <sha> [--delete-branch] [--remote <name>]
 *   node pr.ts ready [PR] [--remote <name>]
 *   node pr.ts create --base <ref> --head <branch|OWNER:BRANCH> --title <t> --body-file <f> [--draft]
 *                     [--remote <name>]
 *
 * PR is a number, URL or head branch; without one, the current branch's PR. `--remote` picks the
 * remote that hosts the PR (default: `upstream`, else `origin`, else the only remote).
 * `base` works before a PR exists: `{host, cli, repo, remote, defaultBranch}` of that remote.
 * `review` posts as the host's review agent, else falls back to your marker comment.
 * `reviews` writes each submitted review that has text, body and inline comments untruncated, to
 * `<dir>/review-<id>.md` (default `.tmp/pr-<n>`) and prints them oldest first as
 * `{id, author, state, submittedAt, commit, url, comments, file}`.
 * `resolve` takes the `id`s of `context.unresolvedThreads[]` as positionals (never a PR, so a
 * numeric Forgejo id is not mistaken for one) and prints `{number, resolved}`.
 * `merge` needs `--sha`, the head you reviewed: it exits 6 without merging when the head moved,
 * and prints `{number, url, state, method, mergeCommit}`. `--delete-branch` then deletes the
 * PR's head branch in its head repository and adds `branchDeleted`, with `reason` when the host
 * refused; that never fails the merge.
 * `ready` prints `{number, url, draft}`. `create` prints the new PR's URL, in the repository of
 * the remote; use `OWNER:BRANCH` as `--head` for a fork.
 * `checks --wait` without `--sha` guards with the local HEAD when the PR head is the current branch.
 * Exit codes: 1 failure, 2 usage, 4 no login, 6 the PR head is not `--sha`, 8 checks pending.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type Check,
  type Cli,
  type Host,
  type MergeMethod,
  type PullSummary,
  type Repo,
  type Review,
  type ReviewEvent,
  type Run,
  type Thread,
  type View,
  ExitError,
  gh,
  gt,
} from "./hosts.ts";

export { ExitError, type PullSummary, type Result, type Run } from "./hosts.ts";

export interface Remote {
  name: string;
  host: string;
  repo: string;
}
/** The base repository a PR lives in, the CLI and login for its host, and the local remotes. */
export interface Target extends Repo {
  host: string;
  cli: Host;
  login: string | null;
  selector: string;
  remotes: Remote[];
  /** The local remote that picked the repository; null when a PR URL did */
  remote: string | null;
}
export interface Checks {
  /** `required` unless the base branch requires no checks; then every check counts */
  scope: "required" | "all";
  state: "pass" | "fail" | "pending" | "none";
  failing: string[];
  pending: string[];
}
export interface LinkedIssue {
  repo: string;
  number: number;
  /** The PR closes it on merge (closing keyword or host link) rather than only mentioning it */
  closes: boolean;
  state: string | null;
  title: string | null;
  url: string | null;
}
export interface Context {
  host: string;
  cli: Cli;
  login: string | null;
  number: number;
  title: string;
  url: string;
  state: View["state"];
  draft: boolean;
  mergeable: boolean | null;
  base: { repo: string; ref: string; remote: string | null; isDefault: boolean };
  head: { repo: string | null; ref: string; sha: string; remote: string | null };
  reviewDecision: string | null;
  checks: Checks;
  unresolvedThreads: Thread[];
  linkedIssues: LinkedIssue[];
}

// ---------- remotes and references ----------

/** Host and OWNER/REPO of an scp-style, ssh:// or http(s):// git remote URL. */
export function parseRemoteUrl(url: string): { host: string; repo: string } | null {
  const m =
    url.match(/^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i) ??
    url.match(/^(?:[^@/]+@)?([^/:]+):(?!\/)(.+?)(?:\.git)?\/?$/);
  if (!m) return null;
  const repo = m[2].split("/").slice(-2).join("/");
  return repo.includes("/") ? { host: m[1].toLowerCase(), repo } : null;
}

export function parseRemotes(remoteV: string): Remote[] {
  const remotes: Remote[] = [];
  for (const line of remoteV.split("\n")) {
    const [name, url, kind] = line.split(/\s+/);
    const parsed = kind === "(fetch)" ? parseRemoteUrl(url) : null;
    if (parsed) remotes.push({ name, ...parsed });
  }
  return remotes;
}

/** The local remote whose URL is OWNER/REPO, preferring one on the same host. */
export function remoteFor(remotes: Remote[], host: string, repo: string | null): string | null {
  if (!repo) return null;
  const same = remotes.filter((r) => r.repo.toLowerCase() === repo.toLowerCase());
  return (same.find((r) => r.host === host) ?? same[0])?.name ?? null;
}

function pickRemote(remotes: Remote[], name?: string): Remote {
  const found = name
    ? remotes.find((r) => r.name === name)
    : (remotes.find((r) => r.name === "upstream") ??
      remotes.find((r) => r.name === "origin") ??
      (remotes.length === 1 ? remotes[0] : undefined));
  if (!found) {
    throw new ExitError(
      name ? `no remote named ${name}` : "cannot tell which remote hosts the PR; pass --remote",
      2,
    );
  }
  return found;
}

const CLOSING = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s*$/i;
const REFERENCE =
  /https?:\/\/([^/\s]+)\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)|(?<![\w/#])(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/g;

/** Issue references in a PR body: `#N`, `OWNER/REPO#N` and issue URLs on the same host. */
export function issueRefs(body: string, host: string, repo: string) {
  const text = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]*`/g, "");
  const refs = new Map<string, { repo: string; number: number; closes: boolean }>();
  for (const m of text.matchAll(REFERENCE)) {
    if (m[1] && m[1].toLowerCase() !== host) continue;
    const ref = { repo: m[2] ?? m[4] ?? repo, number: Number(m[3] ?? m[5]) };
    const closes = CLOSING.test(text.slice(text.lastIndexOf("\n", m.index) + 1, m.index));
    const key = `${ref.repo.toLowerCase()}#${ref.number}`;
    refs.set(key, { ...ref, closes: closes || (refs.get(key)?.closes ?? false) });
  }
  return [...refs.values()];
}

// ---------- target ----------

function hostname(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

/** Picks the host from the PR URL or remote, then `gh` or `gt` by which has a login for it. */
export function resolveTarget(run: Run, opts: { pr?: string; remote?: string }): Target {
  const remotes = parseRemotes(run("git", ["remote", "-v"]).stdout);
  const url = opts.pr?.match(/^https?:\/\/([^/]+)\/([^/]+\/[^/]+)\/pulls?\/(\d+)/);
  const picked = url ? null : pickRemote(remotes, opts.remote);
  const { host, repo } = picked ?? { host: url![1].toLowerCase(), repo: url![2] };
  const selector = url
    ? url[3]
    : (opts.pr?.replace(/^#/, "") ?? run("git", ["branch", "--show-current"]).stdout.trim());
  const common = { host, repo, selector, remotes, remote: picked?.name ?? null };

  type GhAccount = { state: string; active: boolean; login: string };
  const ghStatus = run("gh", ["auth", "status", "--json", "hosts"]);
  const ghHosts = ghStatus.code === 0 ? JSON.parse(ghStatus.stdout).hosts : {};
  const ghAccounts = ((ghHosts[host] ?? []) as GhAccount[]).filter((a) => a.state === "success");
  if (host === "github.com" || ghAccounts.length) {
    if (!ghAccounts.length) throw new ExitError(`gh has no login for ${host}: gh auth login`, 4);
    const login = (ghAccounts.find((a) => a.active) ?? ghAccounts[0]).login;
    return { ...common, cli: gh, login, base: host };
  }

  type GtAccount = { host: string; user: string; active: boolean; credential_available: boolean };
  const gtStatus = run("gt", ["auth", "status", "--json", "host,user,active,credential_available"]);
  const gtAccounts = (gtStatus.code === 0 ? JSON.parse(gtStatus.stdout) : []) as GtAccount[];
  const matches = gtAccounts.filter((a) => a.credential_available && hostname(a.host) === host);
  const account = matches.find((a) => a.active) ?? matches[0];
  if (account) {
    return { ...common, cli: gt, login: account.user, base: account.host.replace(/\/+$/, "") };
  }
  // gt keeps its login in the system keyring, which sandboxed agent shells may not reach
  const env = envLogin(run, ENV_LOGINS.user, host);
  if (env) return { ...common, cli: gt, ...env };
  throw new ExitError(
    `neither gh nor gt has a login for ${host}; log in, or use the host's MCP server`,
    4,
  );
}

/**
 * `gt` wrappers that log in from `with-secrets` through the environment instead of the keyring:
 * `tea` as you, `gt-reviewer` as the review agent (both in the dots repo's .local/bin).
 */
export const ENV_LOGINS = {
  user: path.join(os.homedir(), ".local", "bin", "tea"),
  reviewer: path.join(os.homedir(), ".local", "bin", "gt-reviewer"),
};

/** The login a `gt` wrapper holds for `host`, or null when it has none there. */
export function envLogin(
  run: Run,
  bin: string,
  host: string,
): { login: string; base: string; bin: string } | null {
  const status = run(bin, ["auth", "status", "--json", "host,active"]);
  if (status.code !== 0) return null;
  const active = (JSON.parse(status.stdout) as { host: string; active: boolean }[]).find(
    (a) => a.active,
  );
  if (!active || hostname(active.host) !== host) return null;
  const user = run(bin, ["api", "user", "--jq", ".login"]);
  const login = user.code === 0 ? user.stdout.trim() : "";
  return login ? { login, base: active.host.replace(/\/+$/, ""), bin } : null;
}

function view(run: Run, t: Target, selector = t.selector): View {
  if (!selector) throw new ExitError("no current branch (detached HEAD): name the PR", 2);
  return t.cli.view(run, t, selector);
}

// ---------- commands ----------

function summarize(checks: Check[], scope: Checks["scope"]): Checks {
  const failing = checks.filter((c) => c.outcome === "fail").map((c) => c.name);
  const pending = checks.filter((c) => c.outcome === "pending").map((c) => c.name);
  const state = !checks.length
    ? "none"
    : failing.length
      ? "fail"
      : pending.length
        ? "pending"
        : "pass";
  return { scope, state, failing, pending };
}

function readChecks(run: Run, t: Target, number: number): Checks {
  const required = t.cli.checks(run, t, number, true);
  return required
    ? summarize(required, "required")
    : summarize(t.cli.checks(run, t, number, false) ?? [], "all");
}

function readIssues(run: Run, t: Target, v: View): LinkedIssue[] {
  const same = (a: { repo: string; number: number }, b: { repo: string; number: number }) =>
    a.repo.toLowerCase() === b.repo.toLowerCase() && a.number === b.number;
  const refs = issueRefs(v.body, t.host, t.repo).filter(
    (r) => !same(r, { repo: t.repo, number: v.number }),
  );
  for (const c of v.closing) {
    const found = refs.find((r) => same(r, c));
    if (found) found.closes = true;
    else refs.push({ ...c, closes: true });
  }
  return refs.flatMap((ref) => {
    const issue = t.cli.issue(run, { ...t, repo: ref.repo }, ref.number);
    if (issue?.pull) return [];
    return [
      { ...ref, state: issue?.state ?? null, title: issue?.title ?? null, url: issue?.url ?? null },
    ];
  });
}

export function context(run: Run, t: Target): Context {
  const v = view(run, t);
  return {
    host: t.host,
    cli: t.cli.cli,
    login: t.login,
    number: v.number,
    title: v.title,
    url: v.url,
    state: v.state,
    draft: v.draft,
    mergeable: v.mergeable,
    base: {
      repo: t.repo,
      ref: v.baseRef,
      remote: remoteFor(t.remotes, t.host, t.repo),
      isDefault: v.baseRef === t.cli.defaultBranch(run, t),
    },
    head: {
      repo: v.headRepo,
      ref: v.headRef,
      sha: v.headSha,
      remote: remoteFor(t.remotes, t.host, v.headRepo),
    },
    reviewDecision: v.reviewDecision,
    checks: readChecks(run, t, v.number),
    unresolvedThreads: t.cli.threads(run, t, v.number),
    linkedIssues: readIssues(run, t, v),
  };
}

export interface ChecksResult extends Checks {
  number: number;
  sha: string;
}

/** Reads, or with `wait` waits for, the checks of the PR head; `sha` guards against a new push. */
export function checks(
  run: Run,
  t: Target,
  opts: { wait?: boolean; sha?: string; sleep?: (ms: number) => void },
): ChecksResult {
  const v = view(run, t);
  // Only a PR whose branch is checked out can be guarded by what is checked out
  const local =
    opts.wait && !opts.sha && v.headRef === run("git", ["branch", "--show-current"]).stdout.trim()
      ? run("git", ["rev-parse", "HEAD"]).stdout.trim()
      : "";
  const want = opts.sha ?? local;
  const guard = (sha: string) => {
    if (want && !sha.startsWith(want)) {
      throw new ExitError(`PR #${v.number} head is ${sha}, not ${want}`, 6);
    }
  };
  guard(v.headSha);
  let summary = readChecks(run, t, v.number);
  if (opts.wait) {
    // Checks can take a minute to register after a push
    const sleep = opts.sleep ?? sleepSync;
    for (let tries = 0; summary.state === "none" && tries < 12; tries++) {
      sleep(10_000);
      summary = readChecks(run, t, v.number);
    }
    if (summary.state === "pending") {
      t.cli.watch(run, t, v.number, summary.scope === "required");
      summary = readChecks(run, t, v.number);
    }
    guard(view(run, t, String(v.number)).headSha);
  }
  return { number: v.number, sha: v.headSha, ...summary };
}

/** The comment tag for a marker: `review-code:review` becomes `<!-- review-code:review -->`. */
export function markerTag(marker: string): string {
  return marker.startsWith("<!--") ? marker : `<!-- ${marker} -->`;
}

/** Updates the caller's comment carrying the marker, or creates one; returns its URL. */
export function comment(
  run: Run,
  t: Target,
  opts: { marker: string; body: string; issue?: number },
): string {
  const number = opts.issue ?? view(run, t).number;
  const tag = markerTag(opts.marker);
  const body = opts.body.includes(tag) ? opts.body : `${tag}\n\n${opts.body}`;
  const mine = t.cli
    .comments(run, t, number)
    .find((c) => c.body.includes(tag) && (!t.login || c.author === t.login));
  return t.cli.saveComment(run, t, number, mine?.id ?? null, body);
}

export interface ReviewResult {
  /** `reviewer`: a review by the agent account; `user`: your marker comment, the fallback */
  as: "reviewer" | "user";
  login: string | null;
  url: string;
  /** Why the agent did not review, when `as` is `user` */
  reason?: string;
}

/** The agent's target for this PR, or why it cannot review it. */
function reviewerTarget(run: Run, t: Target, selector: string): Target | string {
  if (!t.cli.review) return `no review agent for ${t.host}`;
  const env = envLogin(run, ENV_LOGINS.reviewer, t.host);
  if (!env) return `gt-reviewer has no login for ${t.host}`;
  if (env.login === t.login) return `gt-reviewer logs in as you (${t.login})`;
  const agent = { ...t, ...env };
  try {
    t.cli.view(run, agent, selector);
  } catch {
    return `${env.login} cannot see ${t.repo}; add it as a collaborator`;
  }
  return agent;
}

/**
 * Reviews the PR as the agent account (inline comments included) when the host has one that can
 * see it; otherwise upserts your marker comment with the body, so the findings always land.
 */
export function review(
  run: Run,
  t: Target,
  opts: { marker: string; body: string; event: ReviewEvent; commentsFile?: string },
): ReviewResult {
  const v = view(run, t);
  const tag = markerTag(opts.marker);
  const body = opts.body.includes(tag) ? opts.body : `${tag}\n\n${opts.body}`;
  const agent = reviewerTarget(run, t, String(v.number));
  if (typeof agent === "string") {
    const url = comment(run, t, { marker: opts.marker, body, issue: v.number });
    return { as: "user", login: t.login, url, reason: agent };
  }
  const url = t.cli.review!(run, agent, v.number, { ...opts, body });
  return { as: "reviewer", login: agent.login, url: url || v.url };
}

export interface BaseInfo {
  host: string;
  cli: Cli;
  repo: string;
  remote: string | null;
  defaultBranch: string;
}

/** The repository a remote points at, resolved before any PR exists. */
export function base(run: Run, t: Target): BaseInfo {
  return {
    host: t.host,
    cli: t.cli.cli,
    repo: t.repo,
    remote: t.remote ?? remoteFor(t.remotes, t.host, t.repo),
    defaultBranch: t.cli.defaultBranch(run, t),
  };
}

export type ReviewFile = Omit<Review, "body" | "comments"> & { comments: number; file: string };

function reviewMarkdown(v: Review): string {
  const title = `# Review ${v.id}: ${v.state} by ${v.author ?? "unknown"}`;
  const facts = [v.submittedAt, v.commit && `at ${v.commit}`, v.url].filter(Boolean).join(", ");
  const parts = [title, facts, v.body.trim()];
  if (v.comments.length) parts.push("## Inline comments");
  for (const c of v.comments) {
    const where = c.line === null ? c.path : `${c.path}:${c.line}`;
    const state = c.resolved ? ", resolved" : "";
    parts.push(`### ${where} (comment ${c.id}${state})`, c.url ?? "", c.body.trim());
  }
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}

/** Writes every review that has a body or inline comments to `dir`, in full. */
export function reviews(run: Run, t: Target, dir?: string): ReviewFile[] {
  const v = view(run, t);
  const out = dir ?? path.join(".tmp", `pr-${v.number}`);
  const written: ReviewFile[] = [];
  for (const { body, comments, ...rest } of t.cli.reviews(run, t, v.number)) {
    if (!body.trim() && !comments.length) continue;
    const file = path.join(out, `review-${rest.id}.md`);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(file, reviewMarkdown({ body, comments, ...rest }));
    written.push({ ...rest, comments: comments.length, file });
  }
  return written;
}

/** Resolves the inline conversations by id. */
export function resolveThreads(
  run: Run,
  t: Target,
  ids: (string | number)[],
): { number: number; resolved: (string | number)[] } {
  const v = view(run, t);
  t.cli.resolve(run, t, v.number, ids);
  return { number: v.number, resolved: ids };
}

export interface MergeResult {
  number: number;
  url: string;
  state: View["state"];
  method: MergeMethod;
  mergeCommit: string | null;
  branchDeleted?: boolean;
  reason?: string;
}

/** Merges only while the head is `sha`, then reads the result back from the host. */
export function merge(
  run: Run,
  t: Target,
  opts: { method: MergeMethod; sha: string; deleteBranch?: boolean },
): MergeResult {
  const before = view(run, t);
  if (!before.headSha.startsWith(opts.sha)) {
    throw new ExitError(`PR #${before.number} head is ${before.headSha}, not ${opts.sha}`, 6);
  }
  // The full sha lets the CLI refuse a push that lands between the check and the merge
  t.cli.merge(run, t, before.number, opts.method, before.headSha);
  const after = view(run, t, String(before.number));
  const result: MergeResult = {
    number: after.number,
    url: after.url,
    state: after.state,
    method: opts.method,
    mergeCommit: after.mergeCommit,
  };
  if (opts.deleteBranch) {
    // The PR's own head repo and ref, never a remote guessed from a branch name
    const reason = before.headRepo
      ? t.cli.deleteBranch(run, t, before.headRepo, before.headRef)
      : "the head repository is gone";
    result.branchDeleted = reason === null;
    if (reason !== null) result.reason = reason;
  }
  return result;
}

/** Marks a draft PR ready; a PR that is not a draft is left alone. */
export function ready(run: Run, t: Target): { number: number; url: string; draft: boolean } {
  const v = view(run, t);
  if (v.draft) t.cli.ready(run, t, v.number);
  return { number: v.number, url: v.url, draft: false };
}

/** Creates the PR in the base repository the remote points at; returns its URL. */
export function create(
  run: Run,
  t: Target,
  opts: { base: string; head: string; title: string; bodyFile: string; draft: boolean },
): string {
  return t.cli.create(run, t, {
    ...opts,
    remote: t.remote ?? remoteFor(t.remotes, t.host, t.repo),
  });
}

/** Every PR of the target's repository, for matching branches to PRs. */
export function listPulls(run: Run, t: Target): PullSummary[] {
  return t.cli.pulls(run, t);
}

// ---------- CLI ----------

export function commandRunner(cwd?: string): Run {
  return (cmd, args, opts = {}) => {
    const r = spawnSync(cmd, args, {
      cwd,
      input: opts.input,
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: [
        opts.input === undefined ? "ignore" : "pipe",
        opts.stream ? 2 : "pipe",
        opts.stream ? 2 : "pipe",
      ],
      env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", GIT_TERMINAL_PROMPT: "0" },
    });
    return {
      code: r.status ?? 1,
      stdout: r.stdout ?? "",
      stderr: r.stderr ?? r.error?.message ?? "",
    };
  };
}

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const USAGE = `usage:
  pr.ts base [--remote <name>]
  pr.ts context [PR] [--remote <name>]
  pr.ts checks [PR] [--wait] [--sha <sha>] [--remote <name>]
  pr.ts comment --marker <m> --body-file <f> [PR | --issue <n>] [--remote <name>]
  pr.ts review --marker <m> --body-file <f> [--comments-file <f>] [--request-changes] [PR] [--remote <name>]
  pr.ts reviews [PR] [--out <dir>] [--remote <name>]
  pr.ts resolve <thread-id>... [--pr <PR>] [--remote <name>]
  pr.ts merge [PR] --method squash|merge|rebase --sha <sha> [--delete-branch] [--remote <name>]
  pr.ts ready [PR] [--remote <name>]
  pr.ts create --base <ref> --head <branch|OWNER:BRANCH> --title <t> --body-file <f> [--draft] [--remote <name>]`;
const VALUE_FLAGS = [
  "remote",
  "sha",
  "marker",
  "body-file",
  "issue",
  "comments-file",
  "pr",
  "method",
  "base",
  "head",
  "title",
  "out",
];
const BOOLEAN_FLAGS = ["wait", "request-changes", "delete-branch", "draft"];

export function main(argv: string[], run: Run): { stdout: string; code: number } {
  const [command, ...rest] = argv;
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i].startsWith("--") ? rest[i].slice(2) : null;
    if (name && BOOLEAN_FLAGS.includes(name)) flags.set(name, "");
    else if (name && VALUE_FLAGS.includes(name) && rest[i + 1] !== undefined)
      flags.set(name, rest[++i]);
    else if (name) throw new ExitError(USAGE, 2);
    else positional.push(rest[i]);
  }
  // `resolve` takes thread ids as positionals, so its PR comes from --pr
  const ids = command === "resolve";
  const pr = ids ? flags.get("pr") : positional[0];
  if (!ids && positional.length > 1) throw new ExitError(USAGE, 2);
  const target = () => resolveTarget(run, { pr, remote: flags.get("remote") });

  switch (command) {
    case "base":
      return { stdout: JSON.stringify(base(run, target()), null, 2), code: 0 };
    case "resolve": {
      if (!positional.length) throw new ExitError(USAGE, 2);
      const result = resolveThreads(run, target(), positional);
      return { stdout: JSON.stringify(result, null, 2), code: 0 };
    }
    case "merge": {
      const method = flags.get("method");
      const sha = flags.get("sha");
      if (!sha || !["squash", "merge", "rebase"].includes(method ?? "")) {
        throw new ExitError(USAGE, 2);
      }
      const result = merge(run, target(), {
        method: method as MergeMethod,
        sha,
        deleteBranch: flags.has("delete-branch"),
      });
      return { stdout: JSON.stringify(result, null, 2), code: 0 };
    }
    case "ready":
      return { stdout: JSON.stringify(ready(run, target()), null, 2), code: 0 };
    case "create": {
      const [baseRef, head, title, bodyFile] = ["base", "head", "title", "body-file"].map((f) =>
        flags.get(f),
      );
      if (!baseRef || !head || !title || !bodyFile || pr) throw new ExitError(USAGE, 2);
      const url = create(run, target(), {
        base: baseRef,
        head,
        title,
        bodyFile,
        draft: flags.has("draft"),
      });
      return { stdout: url, code: 0 };
    }
    case "reviews":
      return {
        stdout: JSON.stringify(reviews(run, target(), flags.get("out")), null, 2),
        code: 0,
      };
    case "context":
      return { stdout: JSON.stringify(context(run, target()), null, 2), code: 0 };
    case "checks": {
      const result = checks(run, target(), { wait: flags.has("wait"), sha: flags.get("sha") });
      const code = { fail: 1, pending: 8, pass: 0, none: 0 }[result.state];
      return { stdout: JSON.stringify(result, null, 2), code };
    }
    case "comment": {
      const marker = flags.get("marker");
      const bodyFile = flags.get("body-file");
      const issue = flags.get("issue");
      if (!marker || !bodyFile || (issue && pr)) throw new ExitError(USAGE, 2);
      const body = fs.readFileSync(bodyFile === "-" ? 0 : bodyFile, "utf8");
      const url = comment(run, target(), {
        marker,
        body,
        issue: issue ? Number(issue) : undefined,
      });
      return { stdout: url, code: 0 };
    }
    case "review": {
      const marker = flags.get("marker");
      const bodyFile = flags.get("body-file");
      if (!marker || !bodyFile) throw new ExitError(USAGE, 2);
      const result = review(run, target(), {
        marker,
        body: fs.readFileSync(bodyFile === "-" ? 0 : bodyFile, "utf8"),
        event: flags.has("request-changes") ? "request_changes" : "comment",
        commentsFile: flags.get("comments-file"),
      });
      return { stdout: JSON.stringify(result, null, 2), code: 0 };
    }
    default:
      throw new ExitError(USAGE, 2);
  }
}

if (import.meta.main) {
  try {
    const { stdout, code } = main(process.argv.slice(2), commandRunner());
    console.log(stdout);
    process.exitCode = code;
  } catch (error) {
    console.error(`pr: ${(error as Error).message}`);
    process.exitCode = error instanceof ExitError ? error.code : 1;
  }
}
