import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const run = (cmd, args) => exec(cmd, args, { timeout: 1200 }).catch(() => undefined);
const safe = (value) =>
  String(value ?? "")
    .replace(/[^A-Za-z0-9_.-]/g, "")
    .slice(0, 48);

// Only these fields cross the SSH connection. No transcript path, title, task label or output.
export function snapshot(row) {
  return {
    id: `${row.pid}-${row.started}`,
    project: safe(basename(row.cwd)),
    status: row.status,
    children: row.children,
    outcome: ["done", "error", "aborted"].includes(row.outcome) ? row.outcome : undefined,
    task: /^task-[\w-]+$/.test(row.failedTask) ? row.failedTask : undefined,
  };
}

export function route(env) {
  if (["bridge", "terminal", "local"].includes(env.PI_DESKTOP)) return env.PI_DESKTOP;
  // Herdr Core's holder runs on the server even for a remote app. Its DISPLAY is not the viewer's.
  if (env.HC_TERMINAL_ID) return "bridge";
  if (env.SSH_TTY || env.SSH_CONNECTION || env.SSH_CLIENT) return "terminal";
  return env.WAYLAND_DISPLAY || env.DISPLAY ? "local" : "terminal";
}

// A persistent server's environment can predate the current SSH attachment.
export async function currentRoute(env = process.env) {
  if (!env.TMUX_PANE || env.PI_DESKTOP) return route(env);
  const clients = await run("tmux", ["list-clients", "-t", env.TMUX_PANE, "-F", "#{client_pid}"]);
  const routes = new Set();
  for (const pid of clients?.stdout.trim().split("\n") ?? []) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const vars = (await readFile(`/proc/${pid}/environ`, "utf8")).split("\0");
      routes.add(route(Object.fromEntries(vars.map((v) => v.split("=", 2)))));
    } catch {
      routes.add("terminal");
    }
  }
  if (routes.has("terminal")) return "terminal";
  if (routes.has("bridge")) return "bridge";
  return routes.has("local") ? "local" : route(env);
}

export function passthrough(osc, tmux = process.env.TMUX) {
  return tmux ? `\x1bPtmux;${osc.replaceAll("\x1b", "\x1b\x1b")}\x1b\\` : osc;
}

export function changes(prev, next) {
  const { status, children, outcome, task } = next;
  const waiting = status === "waiting";
  const error = outcome === "error";
  const pulse = waiting
    ? "needs_attention"
    : status === "working"
      ? "turn_start"
      : error
        ? "error"
        : "idle";
  let notice;
  if (prev) {
    if (task && task !== prev.task) notice = `Background ${safe(task)} failed`;
    else if (waiting && prev.status !== "waiting") notice = "Input needed";
    else if (error && prev.outcome !== "error") notice = "Session failed";
    else if (status === "idle" && prev.status === "working" && outcome === "done")
      notice = "Ready for input";
  }
  return { pulse, children, notice };
}

export async function deliver(title, body, terminal) {
  if (terminal) {
    if (process.stdout.isTTY)
      process.stdout.write(passthrough(`\x1b]777;notify;${title};${body}\x07`));
  } else {
    await run("notify-send", [
      "-a",
      "Pi",
      "-u",
      body === "Ready for input" ? "normal" : "critical",
      "--",
      title,
      body,
    ]);
  }
}

// Native Pi already handles direct Core terminals. tmux eats the OSC 7501 capability query.
// Only the displayed pane can own the enclosing terminal's single root status.
async function reportCore(state) {
  const pane = await run("tmux", [
    "display-message",
    "-p",
    "-t",
    process.env.TMUX_PANE,
    "#{window_active}:#{pane_active}",
  ]);
  if (pane?.stdout.trim() === "1:1")
    process.stdout.write(passthrough(`\x1b]7501;state=${state}:app=pi\x1b\\`));
}

function coreState(row) {
  if (row.status === "waiting") return "blocked";
  if (row.status === "working") return "working";
  return ["done", "error"].includes(row.outcome) ? row.outcome : "idle";
}

// One instance per interactive root. Keep IPC ordered without making turns wait for desktop services.
export function activity({ remote = false, send = deliver, command = run } = {}) {
  const core =
    !remote && process.env.HC_TERMINAL_ID && process.env.TMUX_PANE && process.stdout.isTTY;
  let prev,
    lastPulse,
    pending = Promise.resolve(),
    blocked = false,
    lastNotice,
    lastTime = 0;
  const enqueue = (work) => {
    pending = pending.then(work).catch(() => {});
  };
  function pulse(id, state, children) {
    const model = children ? `Pi+${children}` : "Pi";
    const payload = `${model},0,0,0,0,pi-${id},${process.pid}`;
    enqueue(() =>
      command("noctalia", [
        "msg",
        "plugin",
        "lowcache/claude-companion:pulse-svc",
        "all",
        state,
        payload,
      ]),
    );
  }
  function update(next, target = "local", events) {
    const { pulse: state, children, notice } = changes(prev, next);
    const show = target === "local" && state !== "idle";
    if (lastPulse && !show) {
      pulse(prev.id, "session_end", 0);
      lastPulse = undefined;
    }
    if (show && lastPulse !== `${state}:${children}`) {
      pulse(next.id, state, children);
      lastPulse = `${state}:${children}`;
    }
    if (events && blocked !== (next.status === "waiting")) {
      blocked = !blocked;
      events.emit("herdr:blocked", { active: blocked, label: "Input needed" });
    }
    if (core && (!prev || coreState(prev) !== coreState(next))) {
      enqueue(() => reportCore(coreState(next)));
    }
    if (notice && target !== "bridge" && (notice !== lastNotice || Date.now() - lastTime > 3000)) {
      lastNotice = notice;
      lastTime = Date.now();
      const title = `Pi · ${safe(next.project) || "session"}`;
      enqueue(() => send(title, notice, target === "terminal"));
    }
    prev = next;
  }
  return {
    update,
    close() {
      if (core && prev) enqueue(() => reportCore("clear"));
      if (lastPulse) pulse(prev.id, "session_end", 0);
      lastPulse = prev = undefined;
      return pending;
    },
  };
}
