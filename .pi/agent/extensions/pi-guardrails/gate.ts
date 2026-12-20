import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolve } from "node:path";
import { sensitivePath, mcpTargets } from "./resources.ts";
import { policies } from "./config.ts";
import { denialReason, DEFAULT_OPTIONS } from "../../../../.claude/hooks/organize-guard.ts";
import { collectStrings } from "../../../../.claude/hooks/lib/hook-io.ts";
import { sensitive } from "./data.ts";
import { shellCheck } from "./shell.ts";

export async function gate(
  toolName: string,
  input: Record<string, unknown>,
  ctx: ExtensionContext,
) {
  try {
    const targets =
      toolName === "mcp" || toolName.startsWith("mcp__") ? mcpTargets(input) : undefined;
    const paths = targets?.paths ?? (typeof input.path === "string" ? [input.path] : []);
    if (policies.resources && paths.some((path) => sensitivePath(path, ctx.cwd)))
      return "Protected credential file.";
    if (policies.organization && toolName === "write" && typeof input.path === "string") {
      const reason = denialReason(
        {
          tool_name: "Write",
          tool_input: { file_path: input.path.replace(/^@/, "") },
          cwd: ctx.cwd,
        },
        { ...DEFAULT_OPTIONS, scratchDir: ".tmp" },
      );
      if (reason) return reason;
    }
    let ask = "";
    const commands =
      targets?.commands ??
      ((toolName === "bash" || toolName === "background_task") && typeof input.command === "string"
        ? [input.command]
        : []);
    for (const command of commands) {
      const cwd =
        toolName === "background_task" && typeof input.cwd === "string"
          ? resolve(ctx.cwd, input.cwd)
          : ctx.cwd;
      const verdict = shellCheck(command, cwd);
      if (verdict?.decision === "deny") return verdict.reason;
      if (verdict) ask += verdict.reason + "\n";
    }
    const hit = sensitive(collectStrings(input).join("\n"));
    if (hit?.high)
      ask = [ask, `Sensitive data in ${toolName} input (${hit.label}). Approve only if intended.`]
        .filter(Boolean)
        .join("\n");
    else if (hit)
      ctx.ui.notify("Possible sensitive data in " + toolName + " input: " + hit.label, "warning");
    if (ask && (!ctx.hasUI || !(await ctx.ui.confirm("Guardrails", ask))))
      return "Approval required: " + ask;
  } catch {
    return "Guardrails could not check this operation; blocked.";
  }
}
