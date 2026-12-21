// Behemoth's Codex and Antigravity adapters share Pi's pre-tool gate.
import { spawnSync } from "node:child_process";
import { gate } from "../../../../.pi/agent/extensions/pi-guardrails/gate.ts";
import { isRecord, preToolUse, str } from "../../../../.claude/hooks/lib/hook-io.ts";
import { readFileSync } from "node:fs";

import { evaluatePrompt } from "../../../../.claude/hooks/secret-guard.ts";
import { evaluate as sensitive } from "../../../../.claude/hooks/sensitive-data-guard.ts";
import { evaluate as injection } from "../../../../.claude/hooks/prompt-injection-guard.ts";

function confirmDesktop(message: string) {
  // Keep arguments out of process listings and render as plain text.
  return (
    spawnSync(
      "/usr/bin/zenity",
      [
        "--text-info",
        "--title=Codex approval",
        "--ok-label=Approve",
        "--cancel-label=Deny",
        "--checkbox=I approve this operation",
        "--width=740",
        "--height=420",
      ],
      { input: message, timeout: 90000 },
    ).status === 0
  );
}

export async function decide(event: Record<string, unknown>, confirm = confirmDesktop) {
  const agy = isRecord(event.toolCall) ? event.toolCall : undefined;
  const name = str(agy?.name ?? event.tool_name);
  const raw = agy?.args ?? event.tool_input;
  const args = isRecord(raw) ? raw : {};
  const cwd = str(event.cwd) || process.cwd();
  const command = str(args.CommandLine ?? args.command ?? args.cmd);
  const path = str(args.Path ?? args.file_path ?? args.path);
  const kind = event.hook_event_name ?? event.hookEventName;
  if (kind === "UserPromptSubmit" || kind === "PreInvocation") {
    const prompt = {
      hook_event_name: "UserPromptSubmit",
      prompt: event.prompt ?? event.lastUserInput,
    };
    const hit = [evaluatePrompt(prompt), sensitive(prompt)].find((x) => x?.decision === "block");
    if (!hit) return {};
    const reason =
      "Prompt contains a possible credential or sensitive data. Redact it before resending.";
    return kind === "PreInvocation"
      ? {
          terminationBehavior: "terminate",
          injectSteps: [{ errorMessage: { userMessage: reason } }],
        }
      : { decision: "block", reason };
  }
  if (kind === "PostToolUse") {
    const tool = name === "run_command" ? "Bash" : name === "read_file" ? "Read" : name;
    const post = {
      ...event,
      hook_event_name: kind,
      tool_name: tool,
      tool_input: agy ? { command, path } : args,
      tool_response: agy ? event.result : event.tool_response,
    };
    const data = sensitive(post)?.hookSpecificOutput;
    const warning = injection(post)?.hookSpecificOutput;
    const redacted = isRecord(data) ? data.updatedToolOutput : undefined;
    const context = [data, warning]
      .filter(isRecord)
      .map((x) => str(x.additionalContext))
      .join("\n");
    if (agy) {
      if (!context && redacted === undefined) return {};
      return { overwriteResult: [redacted ?? event.result, context].join("\n") };
    }
    if (redacted !== undefined)
      return {
        decision: "block",
        reason: "Sensitive tool output withheld. Request only non-sensitive fields.",
      };
    return context
      ? { hookSpecificOutput: { hookEventName: kind, additionalContext: context } }
      : {};
  }
  const warnings: string[] = [];
  let ask = "";
  const ctx = {
    cwd,
    hasUI: true,
    ui: {
      notify: (message: string) => warnings.push(message),
      confirm: async (_title: string, reason: string) => {
        ask = reason;
        return true;
      },
    },
  };
  let reason: string | undefined;
  if (name === "apply_patch") {
    for (const [, op, file] of command.matchAll(
      /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/gm,
    )) {
      reason = await gate(op === "Add File" ? "write" : "edit", { path: file }, ctx);
      if (reason) break;
    }
    if (!reason) reason = await gate("edit", { patch: command }, ctx);
  } else if (["Bash", "run_command", "exec_command", "shell_command"].includes(name)) {
    reason = await gate("bash", { command }, ctx);
  } else if (name.startsWith("mcp_") || name === "call_mcp_tool") {
    reason = await gate("mcp", { ...args, args: args.Arguments ?? args.args }, ctx);
  } else {
    reason = await gate(name === "write_file" ? "write" : name, { ...args, path }, ctx);
  }
  if (agy)
    return reason
      ? { decision: "deny", reason }
      : ask
        ? { decision: "force_ask", reason: ask }
        : {};
  if (reason) return preToolUse("deny", reason);
  if (ask && !confirm([ask, cwd, name, JSON.stringify(args, null, 2)].join("\n\n")))
    return preToolUse("deny", "Approval required. " + ask);
  return warnings.length ? { systemMessage: warnings.join("\n") } : {};
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await decide(JSON.parse(readFileSync(0, "utf8")))));
  } catch {
    console.log(
      JSON.stringify(
        process.argv[2] === "agy"
          ? { decision: "deny", reason: "Guard failed" }
          : preToolUse("deny", "Guard failed"),
      ),
    );
  }
}
