import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setupPath, type Context } from "../lib/context.ts";
import { configureKeys } from "./identity.ts";
import { defaultFirewall, hardenedSsh, standardSshPorts } from "./security.ts";

test("bootstrap rejects a symlink or writable executable before running cached Node", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dots-node-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  chmodSync(dir, 0o755);
  // Exercise the privileged branch against a private fixture without sudo or downloads.
  const script = readFileSync(setupPath("install.sh"), "utf8")
    .replaceAll("EUID == 0", "1")
    .replaceAll("/var/cache/dots-setup", dir)
    .replaceAll("0:755", process.getuid!() + ":755")
    .split("ensure_tools()")[0]!;
  const fixture = join(dir, "probe.sh");
  writeFileSync(fixture, script + "\necho ready");
  const probe = () => spawnSync("bash", [fixture], { encoding: "utf8" });
  assert.match(probe().stdout, /ready/);
  const node = join(dir, "node-v24-linux");
  symlinkSync("/usr/bin/true", node);
  assert.match(probe().stderr, /unsafe cached executable/);
  rmSync(node);
  writeFileSync(node, "");
  chmodSync(node, 0o777);
  assert.match(probe().stderr, /unsafe cached executable/);
});

test("missing personal keys never trigger generation or pass init", (t) => {
  const home = mkdtempSync(join(tmpdir(), "dots-keys-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const commands: string[] = [];
  const user = {
    path: (...parts: string[]) => join(home, ...parts),
    succeeds: () => false,
    run: (cmd: string) => commands.push(cmd),
  };
  configureKeys({
    user,
    settings: { userName: "Test", userEmail: "test@example.org", nonInteractive: true },
  } as unknown as Context);
  assert.deepEqual(commands, ["install"]);
});

test("sshd requires effective root denial and only the supported port", () => {
  assert.ok(hardenedSsh("port 22\npermitrootlogin no\n"));
  assert.ok(!hardenedSsh("permitrootlogin prohibit-password"));
  assert.ok(standardSshPorts("port 22\n"));
  assert.ok(!standardSshPorts("port 22\nport 2222\n"));
  assert.ok(!standardSshPorts("port 2222\n"));
  assert.ok(!standardSshPorts("port 22\nlistenaddress [::]:2222\n"));
});

test("live UFW policy catches inactive, missing limits and extra inbound grants", () => {
  const policy = `Status: active
Default: deny (incoming), allow (outgoing), disabled (routed)
22/tcp     LIMIT IN    Anywhere
22/tcp (v6) LIMIT IN Anywhere (v6)`;
  assert.ok(defaultFirewall(policy));
  assert.ok(!defaultFirewall(policy.replace("active", "inactive")));
  assert.ok(!defaultFirewall(policy.replace("deny", "allow")));
  assert.ok(!defaultFirewall(policy.replace("LIMIT", "ALLOW")));
  for (const rule of [
    "80/tcp ALLOW IN Anywhere",
    "443/tcp (v6) ALLOW IN Anywhere (v6)",
    "Anywhere ALLOW IN 192.168.1.0/24",
  ]) {
    assert.ok(!defaultFirewall(policy + "\n" + rule));
  }
});
