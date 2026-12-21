import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { User } from "../lib/user.ts";
import { test } from "node:test";
import { desktopGreeter, desktopInstall } from "../desktop/desktop.ts";
import { Verifier } from "../lib/verify.ts";
import { arch } from "../distros/arch.ts";
import { debian } from "../distros/debian.ts";
import { exposeCommands } from "../distros/applications.ts";
import { fedora } from "../distros/fedora.ts";
import { ubuntu } from "../distros/ubuntu.ts";
import { detectDistro, type Context } from "../lib/context.ts";
import { checkedBrowseInstaller, standalone, t3Release } from "./standalone.ts";

test("only Arch and CachyOS offer workstation setup and a greeter", () => {
  for (const [distro, module] of Object.entries({ debian, ubuntu, fedora, arch, cachyos: arch })) {
    assert.equal(
      detectDistro({ id: distro, idLike: [], versionId: "", prettyName: distro }),
      distro,
    );
    const plan = module.plan({ distro } as Context);
    const defaults = plan.defaults.map((s) => s.name);
    const optional = plan.optional.map((s) => s.name);
    assert.equal(defaults.includes("desktop"), ["arch", "cachyos"].includes(distro));
    assert.equal(optional.includes("antigravity"), distro === "cachyos");
    for (const name of ["browse", "t3code"]) assert.ok(optional.includes(name));
    for (const name of ["herdr", "claude", "agents"]) assert.ok(defaults.includes(name));
    if (module === arch) {
      assert.equal(plan.defaults.find((s) => s.name === "desktop")?.run, desktopInstall);
      assert.equal(plan.optional.find((s) => s.name === "greeter")?.run, desktopGreeter);
      assert.ok(defaults.includes("stow"));
    } else {
      assert.deepEqual(defaults, ["node", "herdr", "claude", "agents"]);
      const gui =
        distro === "debian"
          ? []
          : [
              "apps",
              "browsers",
              "1password",
              ...(distro === "ubuntu" ? ["flathub", "flatpaks"] : ["flatpak"]),
            ];
      assert.deepEqual(optional.sort(), ["browse", "t3code", "herdr-app", ...gui].sort());
    }
  }
});

test("application verification only checks CLI defaults", () => {
  for (const module of [ubuntu, debian, fedora]) {
    const checks: string[] = [];
    const verifier = new Verifier("");
    verifier.check = (description) => {
      checks.push(description);
    };
    module.verify({ user: { path: join } } as unknown as Context, verifier);
    assert.ok(checks.includes("Herdr TUI runs"));
    assert.ok(checks.includes("opencode is v2"));
    assert.doesNotMatch(
      checks.join("\n"),
      /herdr[- ]app|desktop|hyprland|noctalia|greeter|gnome|flatpak|stow|nvim/i,
    );
  }
});

test("verified downloads fail closed and existing applications are preserved", () => {
  assert.throws(() => checkedBrowseInstaller("echo changed"), /SHA-256/);
  assert.throws(() => t3Release("ia32"));
  assert.match(t3Release("arm64").url, /arm64.AppImage$/);
  assert.match(t3Release("x64").digest, /^[a-f0-9]{64}$/);
  for (const step of standalone)
    step.run({ user: { which: () => "/local", path: () => "/other" } } as unknown as Context);
});

test("T3 Code checksum failure removes only the temporary file and never publishes", () => {
  const calls: string[] = [];
  const user = {
    which: () => null,
    path: () => "/bin",
    mkdir: () => {},
    output: (cmd: string) => (cmd === "mktemp" ? "/tmp/download" : "bad"),
    run: (cmd: string) => calls.push(cmd),
  };
  assert.throws(
    () => standalone.find((s) => s.name === "t3code")!.run({ user } as unknown as Context),
    /SHA-256/,
  );
  assert.deepEqual(calls, ["curl", "rm"]);
});

test("The application plan exposes pnpm tools on the stock login PATH without replacing local commands", (t) => {
  const home = mkdtempSync(join(tmpdir(), "debian tools-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const user = new User({
    home,
    name: "tester",
    uid: process.getuid!(),
    gid: process.getgid!(),
    shell: "/bin/bash",
  });
  const bin = user.path(".local/bin");
  const tools = join(user.pnpmHome, "bin");
  mkdirSync(tools, { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(tools, "opencode"), "", { mode: 0o755 });
  writeFileSync(join(bin, "codex"), "custom", { mode: 0o755 });
  for (let i = 0; i < 2; i++) exposeCommands({ user } as Context, "codex", "opencode");
  assert.equal(readlinkSync(join(bin, "opencode")), join(tools, "opencode"));
  assert.equal(user.readFile(join(bin, "codex")), "custom");
});

test("repair T3 launcher only for a verified managed AppImage", (t) => {
  const home = mkdtempSync(join(tmpdir(), "t3-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const user = new User({
    home,
    name: "tester",
    uid: process.getuid!(),
    gid: process.getgid!(),
    shell: "/bin/bash",
  });
  user.mkdir(user.path(".local/bin"));
  const image = user.path(".local/bin/t3code");
  const entry = user.path(".local/share/applications/t3code.desktop");
  writeFileSync(image, "", { mode: 0o755 });
  const output = user.output.bind(user);
  const run = user.run.bind(user);
  let digest = "different";
  user.output = (cmd, args, opts) => (cmd === "sha256sum" ? digest : output(cmd, args, opts));
  user.run = (cmd, args, opts) => {
    if (cmd !== image) return run(cmd, args, opts);
    const file = join(opts!.cwd!, "squashfs-root", args![1]!);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, file.endsWith(".desktop") ? "Exec=AppRun %U" : "icon");
  };
  const ctx = { user, pkg: { name: "apt", install: () => {} } } as unknown as Context;
  const step = standalone.find((s) => s.name === "t3code")!;
  step.run(ctx);
  assert.equal(user.readFile(entry), null);
  digest = t3Release(process.arch).digest;
  step.run(ctx);
  assert.equal(user.readFile(entry), "Exec=t3code %U");
  writeFileSync(entry, "custom");
  step.run(ctx);
  assert.equal(user.readFile(entry), "custom");
});
