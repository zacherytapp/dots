import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.registerCommand("clear", {
    description: "Start a new session (alias for /new)",
    handler: async (_args, ctx) => {
      await ctx.newSession({
        withSession: async (next) => {
          next.ui.notify("✓ New session started", "info");
        },
      });
    },
  });

  pi.registerCommand("exit", {
    description: "Exit Pi (alias for /quit)",
    handler: async (_args, ctx) => {
      // Extension shutdown waits for idle; /quit stops active work.
      if (!ctx.isIdle()) ctx.abort();
      ctx.shutdown();
    },
  });
}
