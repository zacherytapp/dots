// Fetches remote MCP headers from a helper command so tokens stay out of
// opencode.jsonc and out of the environment opencode passes to its shell tool.
// opencode v2 plugin: a default export with an id and setup (Plugin.define is
// the identity function, so the @opencode/plugin import isn't needed).
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";

const run = promisify(execFile);
const bearer = `${homedir()}/.local/bin/mcp-bearer-header`;

const HELPERS = {
  context7: [bearer, "context7"],
  github: [bearer, "github"],
};

export default {
  id: "mcp-headers-helper",
  async setup(ctx) {
    const fetched = await Promise.all(
      Object.entries(HELPERS).map(async ([name, [cmd, ...args]]) => {
        try {
          const { stdout } = await run(cmd, args, { timeout: 20_000 });
          return [name, JSON.parse(stdout)];
        } catch (err) {
          // Log only the exit reason: stdout may hold a token.
          const reason = err.killed ? "timed out" : `exit ${err.code ?? err.name}`;
          console.error(
            `[mcp-headers-helper] headers helper for ${name} failed (${reason}); connecting without its headers`,
          );
          return [name, undefined];
        }
      }),
    );
    await ctx.mcp.transform((editor) => {
      for (const [name, headers] of fetched) {
        const server = editor.get(name);
        if (!headers || server?.type !== "remote" || server.disabled) continue;
        editor.update(name, (cfg) => {
          cfg.headers = { ...cfg.headers, ...headers };
        });
      }
    });
  },
};
