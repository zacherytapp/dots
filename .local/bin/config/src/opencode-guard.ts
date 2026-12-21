// OpenCode v2 server plugin. Run the shared TypeScript guard under Node like Claude and Pi.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";

type Evaluation = {
  action: string;
  resources: string[];
  effect: "allow" | "ask" | "deny";
  message?: string;
};

const guard = join(dirname(realpathSync(fileURLToPath(import.meta.url))), "agent-guard.ts");

async function check(input: object) {
  const child = spawn("node", [guard, "agy"], { stdio: ["pipe", "pipe", "ignore"] });
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify(input));
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
  await new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error("Guard failed"))));
  });
  return JSON.parse(output);
}

export default {
  id: "behemoth-guard",
  async setup(ctx: {
    session: {
      hook(
        name: "prompt",
        callback: (event: { prompt: { text: string } }) => Promise<void>,
      ): Promise<unknown>;
    };
    tool: {
      hook(
        name: "execute.after",
        callback: (event: {
          status: string;
          tool: string;
          input: unknown;
          result?: { output?: string };
        }) => Promise<void>,
      ): Promise<unknown>;
    };
    location: { directory: string };
    permission: {
      hook(name: "evaluate", callback: (event: Evaluation) => Promise<void>): Promise<unknown>;
    };
  }) {
    await ctx.session.hook("prompt", async (event) => {
      const result = await check({
        hook_event_name: "UserPromptSubmit",
        prompt: event.prompt.text,
      });
      if (result.decision === "block" || result.decision === "deny") throw new Error(result.reason);
    });
    await ctx.tool.hook("execute.after", async (event) => {
      if (event.status !== "completed" || typeof event.result?.output !== "string") return;
      const name =
        event.tool === "shell" ? "run_command" : event.tool === "read" ? "read_file" : event.tool;
      const result = await check({
        hookEventName: "PostToolUse",
        toolCall: { name, args: event.input },
        cwd: ctx.location.directory,
        result: event.result.output,
      });
      if (typeof result.overwriteResult === "string")
        event.result = { ...event.result, output: result.overwriteResult };
    });
    await ctx.permission.hook("evaluate", async (event) => {
      if (!["shell", "read", "edit", "write", "grep", "glob"].includes(event.action)) return;
      for (const resource of event.resources) {
        try {
          const toolCall =
            event.action === "shell"
              ? { name: "run_command", args: { CommandLine: resource } }
              : { name: event.action + "_file", args: { Path: resource } };
          const result = await check({ cwd: ctx.location.directory, toolCall });
          if (result.decision === "deny" || result.decision === "force_ask") {
            event.effect = result.decision === "deny" ? "deny" : "ask";
            event.message = result.reason;
            if (event.effect === "deny") return;
          }
        } catch {
          event.effect = "deny";
          event.message = "Could not run Behemoth guard.";
          return;
        }
      }
    });
  },
};
