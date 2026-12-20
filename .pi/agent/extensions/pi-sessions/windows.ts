import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import type { Row } from "./registry.ts";

const run = promisify(execFile);
async function tmux(...args: string[]) {
  const { stdout } = await run("tmux", args, { timeout: 4000 });
  return stdout.trim();
}

// Pane IDs are local to a tmux server. Never select a matching ID on another server.
export function currentPane() {
  const { TMUX, TMUX_PANE } = process.env;
  if (TMUX && TMUX_PANE) return `${TMUX.slice(0, TMUX.lastIndexOf(","))}:${TMUX_PANE}`;
}

async function core(...args: string[]) {
  const { stdout } = await run("hc", [...args], { timeout: 4000 });
  return JSON.parse(stdout);
}

// Match the live process, not a title or working directory shared by multiple sessions.
async function coreTerminal(pid: number): Promise<string | undefined> {
  const { terminals } = await core("ls", "--json");
  for (const { address, agent } of terminals) {
    if (agent !== "pi" || !/^t[a-z0-9]+$/.test(address) || address === process.env.HC_TERMINAL_ID)
      continue;
    const terminal = await core("get", address, "--json").catch(() => undefined);
    if (terminal?.foreground?.pid === pid) return address;
  }
}

async function attach(ctx: ExtensionCommandContext, command: string, args: string[]) {
  const failure = await ctx.ui.custom<string | undefined>((tui, _theme, _keys, done) => {
    tui.stop();
    process.stdout.write("\x1b[2J\x1b[H");
    const child = spawn(command, args, { stdio: "inherit" });
    let error: string | undefined;
    child.once("error", (err) => {
      error = err.message;
    });
    child.once("close", (code) => {
      tui.start();
      tui.requestRender(true);
      done(
        error ??
          (code === 0
            ? undefined
            : `Could not attach with ${command}. Is the session still running?`),
      );
    });
    return { render: () => [], invalidate: () => {} };
  });
  return failure;
}

export async function focus(row: Row, ctx: ExtensionCommandContext): Promise<string | undefined> {
  const here = currentPane();
  const pane = row.pane?.split(":").at(-1);
  if (process.env.HC_TERMINAL_ID) {
    const terminal = await coreTerminal(row.pid).catch(() => undefined);
    if (terminal) return attach(ctx, "hc", ["attach", terminal]);
  }
  if (!here && pane && /^%\d+$/.test(pane)) {
    // Only attach after verifying the default server owns this pane.
    const server = await tmux("display-message", "-p", "-t", pane, "#{socket_path},#{pid}").catch(
      () => "",
    );
    if (server && row.pane === `${server}:${pane}`)
      return attach(ctx, "tmux", ["attach-session", "-t", pane]);
  }
  if (!pane || !/^%\d+$/.test(pane) || !here || row.pane !== here.replace(/%\d+$/, pane)) {
    return `Already running (PID ${row.pid}). Could not focus it here. Switch to its original terminal.`;
  }
  // Selecting a window works even without a client (e.g. a detached session).
  const session = (target: string) => tmux("display-message", "-p", "-t", target, "#{session_id}");
  const from = await session(process.env.TMUX_PANE!);
  const to = await session(pane);
  if (!to) throw new Error("That tmux pane is no longer available.");
  if (from !== to) await tmux("switch-client", "-t", pane);
  await tmux("select-window", "-t", pane);
  await tmux("select-pane", "-t", pane);
}

export async function launch(
  ctx: ExtensionCommandContext,
  agentDir: string,
  cwd: string,
  target?: string | { backgroundArgs: string[] },
): Promise<string | undefined> {
  const file = typeof target === "string" ? target : undefined;
  const backgroundArgs = typeof target === "object" ? target.backgroundArgs : undefined;
  if (file && !existsSync(file)) throw new Error("That session no longer has a saved transcript.");
  // Multiple arguments make tmux exec Pi directly, rather than parsing a shell command.
  const command = ["pi", "--agent-dir", agentDir];
  if (file) command.push("--session", file);
  if (backgroundArgs) command.push(...backgroundArgs);
  // Probe before launching. Never retry a possibly successful launch in another backend.
  if (process.env.HC_TERMINAL_ID && (await core("ls", "--json").catch(() => undefined))) {
    const { address } = await core(
      "run",
      "--bg",
      "--no-parent",
      "--json",
      "--cwd",
      cwd,
      "--",
      ...command,
    );
    if (typeof address !== "string" || !/^t[a-z0-9]+$/.test(address))
      throw new Error("Herdr returned no terminal address. Check /sessions before retrying.");
    if (backgroundArgs) return;
    const failure = await attach(ctx, "hc", ["attach", address]);
    return failure && `${failure} Try hc attach ${address}.`;
  }
  if (currentPane()) {
    const flags: string[] = [];
    if (backgroundArgs) {
      const session = await tmux(
        "display-message",
        "-p",
        "-t",
        process.env.TMUX_PANE!,
        "#{session_id}",
      );
      flags.push("-d", "-t", `${session}:`);
    }
    await tmux("new-window", ...flags, "-c", cwd, ...command);
    return;
  }
  if (!backgroundArgs) {
    if (file) await ctx.switchSession(file);
    else await ctx.newSession({ withSession: async (fresh) => fresh.ui.setEditorText("") });
    return;
  }
  const name = `pi-${randomUUID().slice(0, 8)}`;
  await tmux("new-session", "-d", "-s", name, "-c", cwd, ...command);
  return `Started Pi in tmux. In another terminal run: tmux attach -t ${name}`;
}
