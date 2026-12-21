import { resolve } from "node:path";
import { homedir } from "node:os";
import { isCredentialPath } from "../../../../.claude/hooks/bash-guard.ts";
import { canonicalPath } from "../../../../.claude/hooks/organize-guard.ts";
import { isRecord } from "../../../../.claude/hooks/lib/hook-io.ts";

function protectedPath(path: string) {
  return (
    isCredentialPath(path) ||
    /\/(?:\.gemini|\.t3\/userdata\/providers\/antigravity)\/.*-oauth-token/.test(path) ||
    (/\/\.ssh\/id_[^/]*$/.test(path) && !path.endsWith(".pub")) ||
    /\/(?:\.gnupg|\.config\/credstore(?:\.encrypted)?)(?:\/|$)/.test(path) ||
    /\/(?:\.pi\/agent\/auth\.json|\.env\..+\.local|\.netrc|\.npmrc|\.pypirc|[^/]*\.tfstate(?:\.backup)?)$/.test(
      path,
    )
  );
}

export function sensitivePath(raw: string, cwd: string) {
  const path = resolve(
    cwd,
    raw.replace(/^@/, "").replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir()),
  );
  return protectedPath(path) || protectedPath(canonicalPath(path));
}

/** Both gateway and namespace proxies accept object or JSON-string arguments. */
export function mcpTargets(input: unknown) {
  const paths: string[] = [];
  const commands: string[] = [];
  function visit(value: unknown, depth: number) {
    if (depth > 12) return;
    if (Array.isArray(value)) return value.forEach((item) => visit(item, depth + 1));
    if (!isRecord(value)) return;
    for (const [key, item] of Object.entries(value)) {
      if (key === "args" && typeof item === "string") {
        try {
          visit(JSON.parse(item), depth + 1);
        } catch {
          /* Unstructured arguments still get the sensitive-data scan. */
        }
      } else if (key === "command" && typeof item === "string") commands.push(item);
      else if (/^(?:file_?path|path|file|uri|directory|source|destination)s?$/i.test(key))
        paths.push(...[item].flat().filter((s): s is string => typeof s === "string"));
      else visit(item, depth + 1);
    }
  }
  visit(input, 0);
  return { paths, commands };
}
