#!/usr/bin/env node
/**
 * PreToolUse entry point that runs every guard for a tool call in one Node process.
 *
 * Each guard used to be its own hook, so one Bash call started five Node processes. On a busy
 * machine that helped reach the process limit, and a hook that can't start doesn't guard.
 *
 *  - bash-guard, git-guard: Bash only.
 *  - sensitive-data-guard: every tool in the settings.json matcher.
 *  - sf-cli-guard, soql-guard: loaded only in an SFDX project, or when the call itself mentions
 *    Salesforce or a query, so a production deploy from another folder is still checked.
 *
 * The strictest decision wins (deny, ask, allow) and every reason and context is kept. Each guard
 * keeps its own CLAUDE_DISABLED_HOOKS id. A guard that can't load or throws is reported to the
 * user, and the others still run.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { collectStrings, hookEnabled, isRecord, runHook, str } from "./lib/hook-io.ts";
import type { HookEvent, HookOutput } from "./lib/hook-io.ts";

export const ID = "pretool-guard";

type Evaluate = (event: HookEvent) => HookOutput | null;

export interface Guard {
  id: string;
  applies: (event: HookEvent) => boolean;
  load: () => Promise<Evaluate>;
}

const isBash = (event: HookEvent) => event.tool_name === "Bash";

function inSfdxProject(cwd: string): boolean {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, "sfdx-project.json"))) return true;
    if (dir === dirname(dir)) return false;
  }
}

/** Broader than the Salesforce guards' own checks: it only decides whether to load them. */
const SALESFORCE = /\b(?:sf|sfdx)\b|\bforce:|\/services\/data\/|soql/i;

export function mayTouchSalesforce(event: HookEvent): boolean {
  const text = collectStrings(event.tool_input).join("\n");
  if (SALESFORCE.test(text) || inSfdxProject(str(event.cwd) || process.cwd())) return true;
  const tool = str(event.tool_name);
  return tool.startsWith("mcp__") && (/salesforce|sfdc|sf/i.test(tool) || /\bselect\b/i.test(text));
}

export const GUARDS: Guard[] = [
  {
    id: "bash-guard",
    applies: isBash,
    load: async () => (await import("./bash-guard.ts")).hookOutput,
  },
  {
    id: "git-guard",
    applies: isBash,
    load: async () => (await import("./git-guard.ts")).evaluate,
  },
  {
    id: "sensitive-data-guard",
    applies: () => true,
    load: async () => (await import("./sensitive-data-guard.ts")).evaluate,
  },
  {
    id: "soql-guard",
    applies: mayTouchSalesforce,
    load: async () => (await import("./soql-guard.ts")).evaluate,
  },
  {
    // Last: its Code Analyzer gate can take most of a minute.
    id: "sf-cli-guard",
    applies: (event) => isBash(event) && mayTouchSalesforce(event),
    load: async () => (await import("./sf-cli-guard.ts")).evaluate,
  },
];

const STRICTEST_FIRST = ["deny", "ask", "allow"];

/** One PreToolUse output from several: the strictest decision, with every reason and context. */
export function merge(outputs: HookOutput[]): HookOutput | null {
  if (outputs.length < 2) return outputs[0] ?? null;
  const specifics = outputs.map((o) => o.hookSpecificOutput).filter(isRecord);
  const decided = specifics
    .filter((s) => STRICTEST_FIRST.includes(str(s.permissionDecision)))
    .sort(
      (a, b) =>
        STRICTEST_FIRST.indexOf(str(a.permissionDecision)) -
        STRICTEST_FIRST.indexOf(str(b.permissionDecision)),
    );
  const join = (texts: unknown[], separator: string) =>
    texts.map(str).filter(Boolean).join(separator);

  const specific: Record<string, unknown> = { hookEventName: "PreToolUse" };
  if (decided[0]) {
    specific.permissionDecision = decided[0].permissionDecision;
    specific.permissionDecisionReason = join(
      decided.map((s) => s.permissionDecisionReason),
      "\n",
    );
  }
  const context = join(
    specifics.map((s) => s.additionalContext),
    "\n\n",
  );
  if (context) specific.additionalContext = context;
  const out: HookOutput = { hookSpecificOutput: specific };
  const message = join(
    outputs.map((o) => o.systemMessage),
    "\n",
  );
  if (message) out.systemMessage = message;
  return out;
}

export async function evaluate(event: HookEvent, guards = GUARDS): Promise<HookOutput | null> {
  const outputs: HookOutput[] = [];
  for (const { id, applies, load } of guards) {
    if (!hookEnabled(id, "minimal")) continue;
    try {
      if (!applies(event)) continue;
      const output = (await load())(event);
      if (output) outputs.push(output);
    } catch (err) {
      const why = err instanceof Error ? err.message.split("\n", 1)[0] : String(err);
      outputs.push({ systemMessage: `${ID}: ${id} failed and did not check this call: ${why}` });
    }
  }
  return merge(outputs);
}

if (import.meta.main) await runHook(ID, "minimal", (event) => evaluate(event));
