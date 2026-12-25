import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const local = [
  ".config/zsh/env.local.zsh",
  ".config/zsh/local.zsh",
  ".password-store/item.gpg",
  "Downloads/archive",
  ".local/share/nvim/lazy/plugin/init.lua",
  ".vscode/extensions/plugin/package.json",
  ".config/Code/User/globalStorage/state.vscdb",
  ".config/Code/User/sync/settings.json",
  ".config/Code/User/chatLanguageModels.json",
  ".config/Code/CachedData/state",
  ".pi/agent/models.json",
  ".claude/hooks/herdr-agent-state.sh",
  ".config/git/local.inc",
  ".ssh/config.d/private",
  ".ssh/github",
  ".config/herdr-app/mission-control/session",
  ".config/herdr-app/window.json",
  ".config/herdr-app/shared.json",
  ".config/herdr-app/mods/mc-toast/icons/local.svg",
  ".config/herdr-app/AGENTS.md",
  ".config/herdr/session-snapshots/local.json",
  ".local/bin/herdr-app",
  ".local/share/herdr-app/herdr-app",
  ".pi/agent/mcp-cache.json",
  ".local/share/opencode/auth.json",
  ".config/autostart/local.desktop",
  ".config/mimeapps.list",
  ".ssh/control/socket",
  ".env.local",
  ".claude/.credentials.json",
  ".config/with-secrets/token",
  ".config/credstore/key",
  ".config/credstore.encrypted/key",
  ".config/shell/local.sh",
  ".config/hypr/local/monitors.lua",
  ".config/cachy/pkglist.ignore",
  ".local/state/noctalia/settings.toml",
  ".pi/agent/auth.json",
  ".config/herdr/session.json",
  ".config/herdr/app.sock",
  ".config/herdr/.plugins.lock",
  ".agents/.pi/tasks/state",
  ".worktrees/test/file",
  ".config/hypr/hyprland.lua.t3-capture-backup-1",
  ".zshrc.pre-test",
];
const shared = [
  ".config/Code/User/settings.json",
  ".config/Code/User/keybindings.json",
  ".config/Code/User/mcp.json",
  ".config/Code/User/snippets/example.json",
  ".ssh/config",
  ".config/herdr-app/mission-control.json",
  ".config/herdr-app/mods/mc-toast/main.js",
  ".config/herdr-app/themes/gruvbox-material.json",
  ".ssh/control/.keep",
  ".env.example",
  ".config/herdr/config.toml",
  ".claude/settings.json",
];

test("Git and Stow exclude machine files and retain shared defaults", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "dots-exclusions-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const pkg = join(cwd, "pkg");
  mkdirSync(join(cwd, "home"));
  for (const file of [...local, ...shared]) {
    mkdirSync(dirname(join(pkg, file)), { recursive: true });
    writeFileSync(join(pkg, file), "");
  }
  for (const file of [".gitignore", ".stow-local-ignore"]) copyFileSync(file, join(pkg, file));
  execFileSync("git", ["init", "-q"], { cwd: pkg });
  const ignored = execFileSync(
    "git",
    ["-c", "core.excludesFile=/dev/null", "check-ignore", "--stdin"],
    { cwd: pkg, input: [...local, ...shared].join("\n"), encoding: "utf8" },
  );
  assert.deepEqual(ignored.trim().split("\n"), local);
  const { stderr, status } = spawnSync(
    "stow",
    ["--simulate", "--verbose", "--no-folding", "--target=home", "pkg"],
    { cwd, env: { ...process.env, HOME: join(cwd, "home") }, encoding: "utf8" },
  );
  assert.equal(status, 0, stderr);
  const links = [...stderr.matchAll(/^LINK: (.+?) =>/gm)].map((m) => m[1]);
  assert.deepEqual(links.sort(), shared.toSorted());
});
