import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Keep runtime state separate from the user's fixed startup defaults.
export default function (pi: ExtensionAPI) {
  const path = join(getAgentDir(), "last-used-model.json");
  const remember = (model: { provider: string; id: string } | undefined) => {
    if (!model) return;
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify({ provider: model.provider, id: model.id }) + "\n", {
      mode: 0o600,
    });
    renameSync(temporary, path);
  };

  pi.on("session_start", async (event, ctx) => {
    // Don't affect subagents, resumed conversations, reloads, or explicit CLI choices.
    if (ctx.mode !== "tui") return;
    const explicit = process.argv.some((arg) => /^(--model|--provider|--models)(=|$)/.test(arg));
    const hasConversation = ctx.sessionManager
      .getBranch()
      .some((entry) => entry.type === "message");
    if ((event.reason === "startup" || event.reason === "new") && !hasConversation && !explicit) {
      try {
        // A fixed default takes precedence over an older interactive selection.
        const settings = JSON.parse(readFileSync(join(getAgentDir(), "settings.json"), "utf8"));
        if (settings.defaultModel) return;
        const saved = JSON.parse(readFileSync(path, "utf8"));
        if (typeof saved.provider === "string" && typeof saved.id === "string") {
          const model = ctx.modelRegistry.find(saved.provider, saved.id);
          if (model) await pi.setModel(model);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          ctx.ui.notify(`Could not restore last-used model: ${error}`, "warning");
        }
      }
    }
  });

  pi.on("model_select", (event, ctx) => {
    if (ctx.mode === "tui") remember(event.model);
  });
  pi.on("before_agent_start", (_event, ctx) => {
    if (ctx.mode === "tui") remember(ctx.model);
  });
}
