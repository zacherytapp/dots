// Run on the viewing desktop: node bridge.mjs user@pi-host
import { spawn } from "node:child_process";
import { readFileSync, watch } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { activity, snapshot } from "./desktop.mjs";

async function serve() {
  const { Registry } = await import("./registry.ts");
  const dir = join(homedir(), ".pi", "agent", "session-status");
  const registry = new Registry(dir);
  // Support already running Herdr sessions without reloading them. Old rows have no outcome.
  function eligible(row) {
    if (row.desktop) return row.desktop === "bridge";
    try {
      return readFileSync(`/proc/${row.pid}/environ`, "utf8")
        .split("\0")
        .some((v) => v.startsWith("HC_TERMINAL_ID="));
    } catch {
      return false;
    }
  }
  let last;
  function publish() {
    const rows = registry
      .list()
      .filter((r) => r.status !== "stopped" && eligible(r))
      .map((r) => {
        const s = snapshot(r);
        if (!r.desktop && s.status === "idle") s.outcome = "done";
        return s;
      });
    const line = JSON.stringify(rows);
    if (line !== last) console.log(line);
    last = line;
  }
  watch(dir, (_, name) => {
    if (name?.endsWith(".json")) publish();
  });
  setInterval(publish, 5000); // also retire killed processes
  process.stdout.on("error", () => process.exit());
  process.stdin.resume().on("end", () => process.exit());
  publish();
}

async function listen(host) {
  const command =
    'node="$HOME/.local/share/pnpm/bin/node"; test -x "$node" || node=node; exec "$node" "$HOME/.pi/agent/extensions/pi-sessions/bridge.mjs" --serve';
  const ssh = spawn("ssh", ["-T", "-o", "ServerAliveInterval=15", "--", host, command], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const sessions = new Map();
  let connected = false;
  const stop = () => ssh.kill();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  ssh.on("error", (e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
  ssh.on("exit", (code) => {
    if (code) process.exitCode = 1;
  });
  try {
    for await (const line of createInterface({ input: ssh.stdout })) {
      const live = new Set();
      const rows = JSON.parse(line);
      if (!connected) {
        console.error("Pi desktop connected. Press Ctrl+C to disconnect.");
        connected = true;
      }
      for (const row of rows) {
        if (
          typeof row.id !== "string" ||
          !/^\d+-\d+$/.test(row.id) ||
          !Number.isSafeInteger(row.children) ||
          row.children < 0
        )
          continue;
        live.add(row.id);
        if (!sessions.has(row.id)) sessions.set(row.id, activity({ remote: true }));
        sessions.get(row.id).update(row);
      }
      for (const [id, session] of sessions)
        if (!live.has(id)) {
          void session.close();
          sessions.delete(id);
        }
    }
  } finally {
    stop();
    await Promise.all([...sessions.values()].map((s) => s.close()));
  }
}

const host = process.argv[2];
if (host === "--serve") await serve();
else if (host && !host.startsWith("-")) await listen(host);
else throw new Error("Usage: node bridge.mjs user@pi-host");
