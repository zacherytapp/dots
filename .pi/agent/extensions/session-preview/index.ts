import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export function isSSH(env: NodeJS.ProcessEnv) {
  return Boolean(env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY);
}

interface ServeConfig {
  TCP?: Record<number, unknown>;
  Web?: Record<string, unknown>;
  AllowFunnel?: Record<string, boolean>;
  Foreground?: Record<string, ServeConfig>;
}

function portInUse(config: ServeConfig | null, port: number): boolean {
  if (!config) return false;
  const keys = [...Object.keys(config.Web ?? {}), ...Object.keys(config.AllowFunnel ?? {})];
  return (
    Boolean(config.TCP?.[port]) ||
    keys.some((key) => key.endsWith(`:${port}`)) ||
    Object.values(config.Foreground ?? {}).some((entry) => portInUse(entry, port))
  );
}

async function checkListener(port: number) {
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.setTimeout(1500, () => socket.destroy(new Error("Timeout")));
    socket.once("connect", () => {
      socket.destroy();
      resolve();
    });
    socket.once("error", () => reject(new Error(`Start the HTTP app on 127.0.0.1:${port} first.`)));
  });
}

// Foreground Serve entries belong to the CLI process. Never reset or edit persistent routes.
function serve(port: number, url: string, signal: AbortSignal, onExit: () => void) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn("tailscale", ["serve", `--https=${port}`, `http://127.0.0.1:${port}`], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let ready = false;
    let output = "";
    const stop = () => {
      child.kill("SIGINT");
      setTimeout(() => child.kill("SIGKILL"), 1500).unref();
    };
    const timeout = setTimeout(() => {
      stop();
      reject(
        new Error("Tailscale Serve timed out. Check Serve permissions and HTTPS availability."),
      );
    }, 10000);
    signal.addEventListener("abort", stop, { once: true });
    child.on("error", reject);
    child.once("close", () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", stop);
      onExit();
      if (!ready)
        reject(new Error("Tailscale Serve did not start. Check permissions and port conflicts."));
    });
    const read = (chunk: Buffer) => {
      if (ready || signal.aborted) return;
      output = (output + chunk.toString()).slice(-8192);
      if (
        output.split(/\s+/).some((word) => word === url || word === `${url}/`) &&
        /Ctrl\+C/i.test(output)
      ) {
        ready = true;
        clearTimeout(timeout);
        resolve();
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
  });
}

export default function (pi: ExtensionAPI) {
  const ssh = isSSH(process.env);
  let mode: "auto" | "local" | "tailscale" = "auto";
  const remote = () => (mode === "auto" ? ssh : mode === "tailscale");
  const shares = new Map<number, { url: string; controller: AbortController }>();
  const session = new AbortController();
  let busy = false;

  function status(ctx: ExtensionContext) {
    const label = `${ssh ? "SSH" : "Native"} · ${remote() ? "Tailscale" : "localhost"}`;
    if (ctx.hasUI)
      ctx.ui.setStatus("session-preview", label + (shares.size ? ` (${shares.size} shared)` : ""));
    return label;
  }

  function stopAll() {
    for (const share of shares.values()) share.controller.abort();
    shares.clear();
  }

  pi.on("session_start", (_, ctx) => {
    status(ctx);
  });
  pi.on("session_shutdown", () => {
    session.abort();
    stopAll();
  });
  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections.session_preview = [
      `Session: ${ssh ? "SSH" : "native"}. Keep dev servers on 127.0.0.1.`,
      remote()
        ? "For user-requested web previews use preview_url to request a private Tailscale link. If unavailable or declined, do not expose the service another way."
        : "Use localhost links for user-facing previews; do not publish them.",
    ].join(" ");
  });

  async function query(args: string[], signal: AbortSignal) {
    try {
      const result = await pi.exec("tailscale", args, { timeout: 3000, signal });
      if (result.code === 0) return JSON.parse(result.stdout);
    } catch {
      /* Missing CLI or invalid response. */
    }
    throw new Error("Cannot query Tailscale. Check the CLI and daemon. No new share started.");
  }

  async function preview(port: number, ctx: ExtensionContext, cancel?: AbortSignal) {
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error("Expected a port from 1 to 65535.");
    if (busy) throw new Error("Another preview is starting.");
    busy = true;
    try {
      const signal = cancel ? AbortSignal.any([session.signal, cancel]) : session.signal;
      await checkListener(port);
      signal.throwIfAborted();
      if (!remote()) return `http://localhost:${port}`;
      const existing = shares.get(port);
      if (existing) return existing.url;
      if (!ctx.hasUI)
        throw new Error("An interactive confirmation is required for Tailscale sharing.");
      const state = await query(["status", "--json", "--peers=false"], signal);
      const host = state?.Self?.DNSName?.replace(/\.$/, "");
      if (
        state?.BackendState !== "Running" ||
        !state.Self?.Online ||
        !host ||
        !/^[a-z0-9.-]+$/i.test(host)
      ) {
        throw new Error("Tailscale is offline or has no DNS name. No share started.");
      }
      const url = `https://${host}${port === 443 ? "" : `:${port}`}`;
      const ok = await ctx.ui.confirm(
        "Share this entire HTTP service?",
        `127.0.0.1:${port} → ${url}\nAll permitted tailnet peers can access it until /preview stop or session end, even if another app reuses the port.`,
        { signal },
      );
      if (!ok) throw new Error("Sharing cancelled.");
      const config = await query(["serve", "status", "--json"], signal);
      if (portInUse(config, port)) {
        throw new Error(`Tailscale port ${port} is already configured. Choose another app port.`);
      }
      signal.throwIfAborted();
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      shares.set(port, { url, controller });
      try {
        await serve(port, url, controller.signal, () => {
          if (shares.get(port)?.controller !== controller) return;
          shares.delete(port);
          if (!session.signal.aborted) {
            status(ctx);
            if (!controller.signal.aborted)
              ctx.ui.notify(`Tailscale preview on ${port} ended.`, "warning");
          }
        });
        controller.signal.throwIfAborted();
        status(ctx);
        return url;
      } catch (error) {
        shares.delete(port);
        controller.abort();
        throw error;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    } finally {
      busy = false;
    }
  }

  pi.registerCommand("preview", {
    description: "Preview an HTTP port: /preview [PORT | status | stop | auto | local | tailscale]",
    async handler(args, ctx) {
      const arg = args.trim();
      try {
        if (/^\d+$/.test(arg)) {
          ctx.ui.notify(await preview(Number(arg), ctx), "info");
          return;
        }
        if (busy) throw new Error("A preview is starting. Finish or cancel it first.");
        if (arg === "stop") stopAll();
        else if (arg === "auto" || arg === "local" || arg === "tailscale") {
          mode = arg;
          if (!remote()) stopAll();
        } else if (arg && arg !== "status")
          throw new Error("Use /preview PORT, status, stop, auto, local or tailscale.");
        ctx.ui.notify(
          [
            `${status(ctx)} (${mode})`,
            ...Array.from(shares.values(), (s) => s.url),
            shares.size
              ? "/preview stop ends all these shares"
              : "No active shares. Use /preview PORT.",
          ].join("\n"),
          "info",
        );
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
      }
    },
  });
  pi.registerTool({
    name: "preview_url",
    label: "Preview URL",
    executionMode: "sequential",
    description:
      "Get a URL for a requested HTTP preview on 127.0.0.1. Uses localhost locally or asks before sharing the whole port via Tailscale Serve over SSH.",
    parameters: Type.Object({ port: Type.Integer({ minimum: 1, maximum: 65535 }) }),
    async execute(_id, { port }, signal, _update, ctx) {
      const url = await preview(port, ctx, signal);
      return { content: [{ type: "text", text: url }], details: { url } };
    },
  });
}
