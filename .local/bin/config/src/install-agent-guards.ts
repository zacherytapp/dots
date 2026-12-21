import { homedir, hostname } from "node:os";
import { join, dirname } from "node:path";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { behemoth } from "./lib/profiles.ts";

export function install(home: string, apply: boolean) {
  const guard = join(import.meta.dirname, "agent-guard.ts");
  for (const [agent, relative] of [
    ["codex", ".codex/hooks.json"],
    ["agy", ".gemini/config/hooks.json"],
  ] as const) {
    const file = join(home, relative);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw new Error("Expected regular file: " + file);
    const data = stat ? JSON.parse(readFileSync(file, "utf8")) : {};
    const group = agent === "codex" ? "hooks" : "behemoth-guard";
    const hooks = (data[group] ??= {});

    const command = "node '" + guard.replaceAll("'", "'\\''") + "' " + agent;
    let changed = false;
    for (const event of [
      "PreToolUse",
      "PostToolUse",
      agent === "codex" ? "UserPromptSubmit" : "PreInvocation",
    ]) {
      const pre = (hooks[event] ??= []);
      if (
        pre.some((item: { hooks: { command: string }[] }) =>
          item.hooks.some((h) => h.command === command),
        )
      )
        continue;
      pre.push({ hooks: [{ type: "command", command, timeout: 120 }] });
      changed = true;
    }
    if (!changed) continue;
    console.log(apply ? "merge" : "would merge", file);
    if (!apply) continue;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = file + "." + process.pid;
    writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
  }
  const plugin = join(home, ".config/opencode/plugins/behemoth-guard.ts");
  const source = join(import.meta.dirname, "opencode-guard.ts");
  if (lstatSync(plugin, { throwIfNoEntry: false })) {
    if (realpathSync(plugin) !== source) throw new Error("Existing plugin: " + plugin);
    return;
  }
  console.log(apply ? "link" : "would link", plugin);
  if (apply) {
    mkdirSync(dirname(plugin), { recursive: true });
    symlinkSync(source, plugin);
  }
}

if (import.meta.main) {
  if (hostname() !== behemoth.hostname || process.getuid?.() === 0)
    throw new Error("Run as the Behemoth desktop user");
  install(homedir(), process.argv[2] === "--apply");
}
