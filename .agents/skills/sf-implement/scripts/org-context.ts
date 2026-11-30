#!/usr/bin/env node
/**
 * Identify the Salesforce org a command would touch, from the sf CLI's local org list.
 *
 *   node org-context.ts [--target-org <alias-or-username>]
 *
 * Prints {alias, username, orgId, type, instanceUrl, isDefault, devHub} as JSON. Exits 3 when the
 * org is production or a Dev Hub (writes must stop), 2 when the org is unknown or none is set.
 * Never prints tokens: only the fields above leave the org list.
 */

import { spawnSync } from "node:child_process";

export type OrgType = "scratch" | "sandbox" | "devhub" | "production";
export interface OrgContext {
  alias: string | null;
  username: string;
  orgId: string;
  type: OrgType;
  instanceUrl: string | null;
  isDefault: boolean;
  /** The default Dev Hub's alias or username, or null when none is configured */
  devHub: string | null;
}

interface OrgEntry {
  alias?: string;
  username: string;
  orgId: string;
  instanceUrl?: string;
  isScratch?: boolean;
  isSandbox?: boolean;
  isDevHub?: boolean;
  isDefaultUsername?: boolean;
  isDefaultDevHubUsername?: boolean;
}
type Sf = (args: string[]) => unknown;

export class OrgError extends Error {
  readonly code: number;
  constructor(message: string, code: number) {
    super(message);
    this.code = code;
  }
}

function typeOf(org: OrgEntry): OrgType {
  if (org.isScratch) return "scratch";
  if (org.isSandbox) return "sandbox";
  return org.isDevHub ? "devhub" : "production";
}

/** Resolves `target` (or the default org) against `sf org list --json` and classifies it. */
export function orgContext(sf: Sf, target?: string): OrgContext {
  const list = (sf(["org", "list", "--json"]) as { result: Record<string, OrgEntry[]> }).result;
  const orgs = [
    ...new Map(
      Object.values(list)
        .flat()
        .map((o) => [o.username, o] as const),
    ).values(),
  ];
  const org = target
    ? orgs.find((o) => o.alias === target || o.username === target)
    : orgs.find((o) => o.isDefaultUsername);
  if (!org) {
    throw new OrgError(
      target ? `no authorized org named ${target}` : "no default target-org; pass --target-org",
      2,
    );
  }
  const hub = orgs.find((o) => o.isDefaultDevHubUsername);
  return {
    alias: org.alias ?? null,
    username: org.username,
    orgId: org.orgId,
    type: typeOf(org),
    instanceUrl: org.instanceUrl ?? null,
    isDefault: Boolean(org.isDefaultUsername),
    devHub: hub ? (hub.alias ?? hub.username) : null,
  };
}

function runSf(args: string[]): unknown {
  const r = spawnSync("sf", args, { encoding: "utf8", maxBuffer: 1 << 26 });
  try {
    return JSON.parse(r.stdout);
  } catch {
    throw new OrgError(`sf ${args.join(" ")}: ${r.stderr?.trim() || r.error?.message}`, 1);
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--target-org");
  try {
    const context = orgContext(runSf, i >= 0 ? args[i + 1] : undefined);
    console.log(JSON.stringify(context, null, 2));
    if (context.type === "production" || context.type === "devhub") {
      console.error(`org-context: ${context.alias ?? context.username} is ${context.type}`);
      process.exitCode = 3;
    }
  } catch (error) {
    console.error(`org-context: ${(error as Error).message}`);
    process.exitCode = error instanceof OrgError ? error.code : 1;
  }
}
