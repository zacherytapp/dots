#!/usr/bin/env node
/**
 * Compact findings worklist for a PR: one line per unresolved thread, failing check and
 * review-code finding. Usage: worklist.ts [PR] [--review-body <file>] [--remote <name>]
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Thread } from "./hosts.ts";
import type { Checks } from "./pr.ts";

/** The part of `pr.ts context` the worklist reads */
export type WorklistInput = { unresolvedThreads: Thread[]; checks: Pick<Checks, "failing"> };

const EXCERPT = 160;

function squash(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > EXCERPT ? `${flat.slice(0, EXCERPT - 1)}…` : flat;
}

/** How far into a thread body a severity tag counts */
const TAG_WINDOW = 40;

/** A thread is a nit only when tagged so; untagged feedback is required work. */
function severity(body: string): "blocker" | "nit" {
  return /\bnit\b/i.test(body.slice(0, TAG_WINDOW)) ? "nit" : "blocker";
}

export function reviewFindings(body: string): string[] {
  const lines: string[] = [];
  for (const raw of body.split("\n")) {
    const m = raw.match(/^\s*(?:[-*]|\d+\.)\s+\**(blocker|nit)\**[:\s-]*(.*)$/i);
    if (m) lines.push(`${m[1].toLowerCase()} - - review ${squash(m[2])}`);
  }
  return lines;
}

export function worklist(context: WorklistInput, reviewBody = ""): string {
  const lines: string[] = [];
  for (const t of context.unresolvedThreads) {
    const where = t.path ? (t.line === null ? t.path : `${t.path}:${t.line}`) : "-";
    lines.push(`${severity(t.body)} ${t.id} ${where} ${t.author ?? "-"} ${squash(t.body)}`);
  }
  for (const name of context.checks.failing) lines.push(`check ${name} - - failing`);
  lines.push(...reviewFindings(reviewBody));
  return lines.join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const take = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const bodyFile = take("--review-body");
  const remote = take("--remote");
  const pr = args[0];
  const prTs = path.join(import.meta.dirname, "pr.ts");
  const cmd = [prTs, "context", ...(pr ? [pr] : []), ...(remote ? ["--remote", remote] : [])];
  const res = spawnSync(process.execPath, cmd, { encoding: "utf8" });
  if (res.status !== 0) {
    console.error(res.stderr.trim() || `pr.ts context exited ${res.status}`);
    process.exit(res.status ?? 1);
  }
  const body = bodyFile ? fs.readFileSync(bodyFile, "utf8") : "";
  console.log(worklist(JSON.parse(res.stdout) as WorklistInput, body));
}
