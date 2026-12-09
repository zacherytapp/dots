// Claude Code's own record of each session it runs (~/.claude/jobs/<id>/state.json): its state
// (working, blocked = waiting for you, done, failed), what it is doing now (`detail`), its name
// and folder. Interactive sessions started in a terminal have one too, so this is how an agent
// that reports nothing to Herdr still shows its real state. Pure.

import type { Status } from "herdr";

export interface Job {
  id: string;
  machine: string | null;
  state: string;
  detail: string;
  name: string;
  cwd: string;
  sessionId: string;
  /** ms since the epoch. */
  updated: number;
  tokens: number | null;
}

/** Finished for good: everything else is a job not yet closed out. */
export const CLOSED = new Set(["done", "failed"]);

/** One job from its state.json text; null for a file caught mid-write (the next look has it). */
export function parseJob(id: string, text: string, machine: string | null): Job | null {
  try {
    const s = JSON.parse(text) as Record<string, unknown>;
    const str = (k: string) => (typeof s[k] === "string" ? (s[k] as string) : "");
    const updated = Date.parse(str("updatedAt") || str("createdAt"));
    return {
      id,
      machine,
      state: str("state") || "unknown",
      detail: str("detail").replace(/\s+/g, " ").trim(),
      name: str("name") || str("intent").slice(0, 60) || id,
      cwd: str("cwd"),
      sessionId: str("sessionId") || str("resumeSessionId"),
      updated: Number.isFinite(updated) ? updated : 0,
      tokens: typeof s.tokens === "number" ? s.tokens : null,
    };
  } catch {
    return null;
  }
}

/** `\x1e<id>\n<state.json>` blocks from the reader. */
export function parseJobs(stdout: string, machine: string | null): Job[] {
  const jobs: Job[] = [];
  for (const block of stdout.split("\x1e").slice(1)) {
    const nl = block.indexOf("\n");
    if (nl <= 0) continue;
    const job = parseJob(block.slice(0, nl).trim(), block.slice(nl + 1), machine);
    if (job) jobs.push(job);
  }
  return jobs;
}

/** What one read of a machine found: nothing new, or its jobs and the checksum to send next time. */
export type JobsRead = { same: true } | { same: false; sum: string; jobs: Job[] };

/** The reader's answer: `\x1dsame`, or `\x1d<sum>` then the job blocks (nothing at all: no jobs). */
export function parseRead(stdout: string, machine: string | null): JobsRead {
  if (!stdout.startsWith("\x1d")) return { same: false, sum: "", jobs: parseJobs(stdout, machine) };
  const nl = stdout.indexOf("\n");
  const head = stdout.slice(1, nl < 0 ? undefined : nl).trim();
  if (head === "same") return { same: true };
  return { same: false, sum: head, jobs: nl < 0 ? [] : parseJobs(stdout.slice(nl + 1), machine) };
}

/**
 * Remote polls between reads of a machine: every tick while a job there is working or waiting
 * for you (its state is about to matter), every `idle`th otherwise or while the window is hidden.
 */
export function remoteEvery(jobs: Job[], now: number, visible: boolean, idle = 5): number {
  if (!visible) return idle;
  return jobs.some((j) => jobStatus(j, now) !== "idle") ? 1 : idle;
}

/**
 * The jobs whose record changed in a watched batch: `<root>/<id>/state.json` (other files under
 * a job, like its tmp/, don't count). Null when the batch names the root itself, which means too
 * much changed to list: read everything.
 */
export function changedJobs(paths: string[], root: string): string[] | null {
  const base = root.replace(/\/+$/, "");
  const ids = new Set<string>();
  for (const p of paths) {
    const path = p.replace(/\/+$/, "");
    if (path === base) return null;
    if (!path.startsWith(`${base}/`)) continue;
    const [id, file, ...rest] = path.slice(base.length + 1).split("/");
    if (id && file === "state.json" && !rest.length) ids.add(id);
  }
  return [...ids];
}

/** `jobs` with the given records put in place of, or added to, those with the same id. */
export function mergeJobs(jobs: Job[], changed: Job[]): Job[] {
  const by = new Map(jobs.map((j) => [j.id, j]));
  for (const j of changed) by.set(j.id, j);
  return [...by.values()];
}

/**
 * A working job rewrites its record every few seconds, and a long command still finishes well
 * within this. A job left "working" longer than that died without closing out (its process was
 * killed, or its session was resumed elsewhere), so it counts as idle, not as a spinner forever.
 */
export const STALE_WORKING = 60 * 60000;

export function jobStatus(job: Pick<Job, "state" | "updated">, now: number): Status {
  if (job.state === "working") return now - job.updated < STALE_WORKING ? "working" : "idle";
  if (job.state === "blocked") return "blocked";
  return "idle";
}

const norm = (s: string) =>
  s
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .trim()
    .toLowerCase();

/** Same folder, or one inside the other (an agent started in a subfolder of its pane's). */
function related(a: string, b: string): boolean {
  const x = a.replace(/\/+$/, "") || "/";
  const y = b.replace(/\/+$/, "") || "/";
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

/**
 * The job behind an agent pane: same machine, a related folder, and the same name as one of the
 * pane's titles (Claude Code titles its terminal with the session name, so pass that raw title,
 * not only a tab name someone gave it). The same folder beats a nested one, then the newest.
 * With `fallback`, also the only open job in exactly that folder; callers pass it only once every
 * pane has had its chance to match by name, and only for the one pane left in that folder, so a
 * pane can't take another's job.
 */
export function matchJob(
  jobs: Job[],
  machine: string | null,
  cwd: string | null,
  titles: string | (string | null | undefined)[],
  taken: Set<string>,
  fallback = false,
): Job | null {
  if (!cwd) return null;
  const names = new Set(
    (Array.isArray(titles) ? titles : [titles]).map((t) => norm(t ?? "")).filter(Boolean),
  );
  const near = jobs.filter(
    (j) => j.machine === machine && !taken.has(j.id) && j.cwd && related(j.cwd, cwd),
  );
  const named = near
    .filter((j) => names.has(norm(j.name)))
    .sort((a, b) => Number(b.cwd === cwd) - Number(a.cwd === cwd) || b.updated - a.updated);
  if (named.length) return named[0];
  if (!fallback) return null;
  const open = near.filter((j) => j.cwd === cwd && !CLOSED.has(j.state));
  return open.length === 1 ? open[0] : null;
}

/**
 * Polls to skip after `fails` reads in a row failed, so an unreachable machine is tried less and
 * less often (every 2nd, 4th, 8th... tick, at most every 12th) instead of every tick.
 */
export function skipAfterFailures(fails: number): number {
  return fails <= 0 ? 0 : Math.min(2 ** fails - 1, 11);
}

/**
 * Stable text for a job list: equal text means nothing visible changed. A working job rewrites
 * its record every few seconds with only a new time, and nothing drawn is finer than a minute
 * (how long ago, the order among equals), so the time counts by the minute.
 */
export function jobsKey(jobs: Job[]): string {
  return jobs
    .map(
      (j) =>
        `${j.machine}/${j.id}/${j.state}/${j.detail}/${j.name}/${Math.floor(j.updated / 60000)}`,
    )
    .join("\n");
}
