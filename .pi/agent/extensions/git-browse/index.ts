import { copyToClipboard, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveBrowseUrl, complete } from "./browse.ts";

async function openLocally(pi: ExtensionAPI, cwd: string, url: string): Promise<boolean> {
  const env = process.env;
  if (
    env.SSH_CONNECTION ||
    env.SSH_CLIENT ||
    env.SSH_TTY ||
    env.MOSH_CONNECTION ||
    env.PI_CLIPBOARD_OSC52 === "1"
  ) {
    return false;
  }
  const opener =
    process.platform === "darwin" ? "open" : process.platform === "linux" ? "xdg-open" : undefined;
  if (!opener) return false;

  try {
    const result = await pi.exec(opener, [url], { cwd, timeout: 5_000 });
    return result.code === 0 && !result.killed;
  } catch {
    return false;
  }
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand("gitbrowse", {
    description: "Open the current branch, repo, path[:line-line], or revision in the browser",
    async getArgumentCompletions(prefix) {
      const values = await complete(process.cwd(), prefix).catch(() => []);
      return values.length ? values.map((value) => ({ value, label: value })) : null;
    },
    async handler(args, ctx) {
      if (!ctx.hasUI) return;
      try {
        const result = await resolveBrowseUrl(ctx.cwd, args, (names) =>
          ctx.ui.select("Choose a Git remote", names),
        );
        if (!result) return;

        const { url, warnings } = result;
        let message = url;
        if (await openLocally(pi, ctx.cwd, url)) {
          message = `Opened ${url}`;
        } else if (ctx.mode !== "rpc") {
          // OSC 52 would corrupt the RPC client's JSON stream.
          try {
            await copyToClipboard(url);
            message = `Copied to clipboard: ${url}`;
          } catch (error) {
            ctx.ui.notify([url, ...warnings, String(error)].join("\n"), "error");
            return;
          }
        }
        ctx.ui.notify([message, ...warnings].join("\n"), warnings.length ? "warning" : "info");
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
      }
    },
  });
}
