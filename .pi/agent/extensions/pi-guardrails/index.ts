import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadError } from "../../../../.claude/hooks/lib/guardrails-patterns.ts";
import { policies } from "./config.ts";
import { registerDataChecks } from "./data.ts";
import { gate } from "./gate.ts";

export default function guardrails(pi: ExtensionAPI) {
  registerDataChecks(pi);
  const degraded = loadError()
    ? "Warning: shared credential patterns unavailable; detection is incomplete."
    : "";
  if (degraded) pi.on("session_start", (_, ctx) => ctx.ui.notify(degraded, "warning"));
  pi.registerCommand("guardrails", {
    description: "Show active protections",
    handler: async (_, ctx) =>
      ctx.ui.notify(
        Object.entries(policies)
          .map(([name, on]) => name + ": " + (on ? "on" : "off"))
          .concat(degraded)
          .filter(Boolean)
          .join("\n"),
      ),
  });
  pi.on("tool_call", async ({ toolName, input }, ctx) => {
    const reason = await gate(toolName, input, ctx);
    if (reason) return { block: true, reason };
  });
  pi.on("user_bash", async ({ command }, ctx) => {
    const reason = await gate("bash", { command }, ctx);
    if (reason)
      return { result: { output: reason, exitCode: 1, cancelled: false, truncated: false } };
  });
}
