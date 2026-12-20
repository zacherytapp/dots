import { getAgentDir, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { searchIndex } from "./client.ts";
import { searchCurrent } from "./current.ts";
import type { Hit } from "./extract.ts";
import { parseQuery, type Role } from "./query.ts";

export type { Hit, Role };

export async function search(
  ctx: ExtensionContext,
  all: boolean,
  query: string,
  role: Role,
  signal: AbortSignal,
): Promise<Hit[]> {
  if (signal.aborted) return [];
  const parsed = parseQuery(query, role);
  if (all) return searchIndex(getAgentDir(), parsed, signal);
  const manager = ctx.sessionManager;
  const session = {
    file: manager.getSessionFile(),
    cwd: manager.getCwd(),
    name: manager.getSessionName(),
  };
  return searchCurrent(manager.getEntries(), session, parsed);
}
