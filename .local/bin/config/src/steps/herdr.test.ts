import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { repoDir, type Context } from "../lib/context.ts";
import { User } from "../lib/user.ts";
import { debian } from "../distros/debian.ts";
import { fedora } from "../distros/fedora.ts";
import { ubuntu } from "../distros/ubuntu.ts";
import { installHerdr, installTool, release, seedPreferences } from "./herdr.ts";

const sha256 = "a".repeat(64);
const url = "https://example.org/build";
const version = "1.2.3";

test("Herdr reads both release formats and rejects unavailable or unverified builds", () => {
  const tui = { version, assets: { "linux-x86_64": url }, sha256: { "linux-x86_64": sha256 } };
  const app = { version, targets: { "linux-aarch64": { url, sha256 } } };
  assert.deepEqual(release("herdr", tui, "x64"), { version, url, sha256 });
  for (const tool of ["herdr-app", "herdr-core"] as const) {
    assert.deepEqual(release(tool, app, "arm64"), { version, url, sha256 });
    assert.throws(() => release(tool, app, "x64"));
    assert.throws(() => release(tool, app, "ia32"));
  }
  assert.throws(() => release("herdr", { ...tui, sha256: {} }, "x64"));
  assert.throws(() =>
    release("herdr", { ...tui, assets: { "linux-x86_64": "http://example.org" } }, "x64"),
  );
});

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "herdr test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const user = new User({
    home,
    name: "tester",
    uid: process.getuid!(),
    gid: process.getgid!(),
    shell: "/bin/sh",
  });
  mkdirSync(user.path(".config/herdr-app"), { recursive: true });
  return user;
}

test("seed only portable preferences, keeping local state, malformed files and repeat runs intact", (t) => {
  const user = fixture(t);
  const path = user.path(".config/herdr-app/shared.json");
  seedPreferences(user);
  const defaults = JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual(defaults, {
    layout: "tmux",
    "mc.agents.mode": "priority",
    "mc.forgejo.scope": "space",
    "mc.pulls.scope": "space",
    "mc.issues.scope": "all",
  });
  const local = { layout: "main", "space.colors": { test: 1 }, "mc.issues.scope": "space" };
  writeFileSync(path, JSON.stringify(local));
  seedPreferences(user);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { ...defaults, ...local });
  for (const raw of [JSON.stringify({ ...defaults, ...local }), "{broken", "[]"]) {
    writeFileSync(path, raw);
    seedPreferences(user);
    assert.equal(readFileSync(path, "utf8"), raw);
  }
});

test("repeat setup links bundled assets, preserves settings, and avoids duplicate hooks", (t) => {
  const user = fixture(t);
  const bin = user.path(".local/bin");
  const settings = user.path(".claude/settings.json");
  const prefs = user.path(".config/herdr-app/settings.json");
  user.mkdir(bin, user.path(".claude"));
  writeFileSync(settings, "original");
  writeFileSync(prefs, "custom");
  for (const name of ["herdr", "herdr-app", "herdr-core"])
    writeFileSync(join(bin, name), "", { mode: 0o755 });
  writeFileSync(join(bin, "herdr-app.svg"), "<svg/>");
  let integrations = 0;
  const run = user.run.bind(user);
  user.run = (cmd, args, opts) => {
    if (cmd === "herdr") {
      assert.deepEqual(args, ["integration", "install", "claude"]);
      integrations++;
      writeFileSync(settings, "vendor additions");
      return;
    }
    assert.notEqual(cmd, "curl");
    run(cmd, args, opts);
  };
  const output = user.output.bind(user);
  user.output = (cmd, args, opts) => {
    if (args?.[0] === "integration") return integrations ? "claude: current" : "claude: missing";
    if (args?.[0] === "--version") return cmd + " 1.2.3";
    assert.notEqual(cmd, "curl");
    return output(cmd, args, opts);
  };
  user.capture = () => ({ status: 0, stdout: "herdr 1.2.3", stderr: "" });
  const ctx = {
    user,
    repoDir,
    settings: { skipUpgrade: true },
    pkg: { name: "apt", install: () => {} },
  } as unknown as Context;
  installHerdr(ctx);
  installHerdr(ctx);
  assert.equal(integrations, 1);
  assert.equal(user.readFile(settings), "original");
  assert.equal(user.readFile(prefs), "custom");
  assert.equal(realpathSync(join(bin, "hc")), join(bin, "herdr-core"));
  for (const rel of [
    "herdr/config.toml",
    "herdr/scripts/status.sh",
    "herdr-app/scripts/status.sh",
    "herdr-app/layouts/tmux.json",
    "herdr-app/themes/gruvbox-material.json",
    "herdr-app/mods/mc-toast/main.js",
  ]) {
    assert.equal(
      realpathSync(user.path(".config", rel)),
      realpathSync(join(repoDir, ".config", rel)),
    );
  }
  const launcher = user.path(".local/share/applications/herdr-app.desktop");
  assert.ok(user.readFile(launcher)?.includes(`Exec="${bin}/herdr-app"`));
  if (user.which("desktop-file-validate")) user.run("desktop-file-validate", [launcher]);
});

test("upgrades skip current and newer versions and never publish a corrupt download", (t) => {
  const user = fixture(t);
  const bin = user.path(".local/bin/herdr");
  user.mkdir(user.path(".local/bin"));
  writeFileSync(bin, "original", { mode: 0o755 });
  const output = user.output.bind(user);
  const target = process.arch === "x64" ? "linux-x86_64" : "linux-aarch64";
  user.output = (cmd, args, opts) =>
    cmd === "curl"
      ? JSON.stringify({ version, assets: { [target]: url }, sha256: { [target]: sha256 } })
      : output(cmd, args, opts);
  let downloads = 0;
  const run = user.run.bind(user);
  user.run = (cmd, args, opts) => {
    if (cmd === "curl") {
      downloads++;
      writeFileSync(args!.at(-2)!, "corrupt");
    } else run(cmd, args, opts);
  };
  let installed = version;
  user.capture = () => ({ status: 0, stdout: "herdr " + installed, stderr: "" });
  installTool(user, "herdr", false);
  installed = "1.10.0";
  installTool(user, "herdr", false);
  assert.equal(downloads, 0);
  installed = "1.1.0";
  assert.throws(() => installTool(user, "herdr", false), /checksum mismatch/);
  assert.equal(downloads, 1);
  assert.equal(user.readFile(bin), "original");
});

test("a current Herdr script still needs a registered Claude session hook", (t) => {
  const user = fixture(t);
  const path = user.path(".claude/settings.json");
  user.mkdir(user.path(".local/bin"));
  for (const name of ["herdr", "herdr-app", "herdr-core"])
    writeFileSync(user.path(".local/bin", name), "", { mode: 0o755 });
  user.capture = () => ({ status: 0, stdout: "herdr 1.2.3", stderr: "" });
  user.output = (_cmd, args) => (args?.[0] === "integration" ? "claude: current" : "herdr 1.2.3");
  const run = user.run.bind(user);
  let installs = 0;
  user.run = (cmd, args, opts) => {
    if (cmd !== "herdr") return run(cmd, args, opts);
    installs++;
    writeFileSync(
      path,
      JSON.stringify({
        hooks: {
          SessionStart: [
            { hooks: [{ command: "bash ~/.claude/hooks/herdr-agent-state.sh session" }] },
          ],
        },
      }),
    );
  };
  const ctx = {
    user,
    repoDir,
    settings: { skipUpgrade: true },
    pkg: { name: "apt", install: () => {} },
  } as unknown as Context;
  installHerdr(ctx);
  installHerdr(ctx);
  assert.equal(installs, 1);
  writeFileSync(path, "{}");
  installHerdr(ctx);
  assert.equal(installs, 2);
});

test("application defaults leave headless and customized desktops alone on repeat", (t) => {
  for (const distro of [ubuntu, debian, fedora]) {
    for (const customized of [false, true]) {
      const user = fixture(t);
      rmSync(user.path(".config/herdr-app"), { recursive: true });
      const paths = [
        ".config/autostart/custom.desktop",
        ".config/dconf/user",
        ".config/mimeapps.list",
        ".config/hypr/hyprland.lua",
      ];
      if (customized) {
        for (const path of paths) {
          mkdirSync(dirname(user.path(path)), { recursive: true });
          writeFileSync(user.path(path), "keep");
        }
      }
      user.mkdir(user.path(".local/bin"), user.path(".claude"));
      for (const tool of ["herdr", "herdr-core"])
        writeFileSync(user.path(".local/bin", tool), "", { mode: 0o755 });
      writeFileSync(
        user.path(".claude/settings.json"),
        JSON.stringify({
          hooks: {
            SessionStart: [
              { hooks: [{ command: "bash ~/.claude/hooks/herdr-agent-state.sh session" }] },
            ],
          },
        }),
      );
      user.capture = () => ({ status: 0, stdout: "herdr 1.2.3", stderr: "" });
      user.output = (_cmd, args) =>
        args?.[0] === "integration" ? "claude: current" : "herdr 1.2.3";
      const ctx = {
        user,
        repoDir,
        settings: { skipUpgrade: true },
        pkg: {
          name: distro.pkg.name,
          install: (pkgs: string[]) => assert.deepEqual(pkgs, ["curl", "tar", "gzip", "jq", "fzf"]),
        },
      } as unknown as Context;
      const herdr = distro.plan(ctx).defaults.find((s) => s.name === "herdr")!;
      for (let i = 0; i < 2; i++) {
        herdr.run(ctx);
        for (const path of paths)
          assert.equal(user.readFile(user.path(path)), customized ? "keep" : null);
        for (const path of [
          ".config/herdr-app",
          ".local/share/applications",
          ".local/share/icons",
          ".local/bin/herdr-app",
        ])
          assert.equal(existsSync(user.path(path)), false);
      }
    }
  }
});
