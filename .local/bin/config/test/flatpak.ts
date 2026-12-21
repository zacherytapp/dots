// Run as root in a fresh, disposable KVM guest with Flatpak and the system
// Flathub remote configured: node test/flatpak.ts --disposable-vm
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const apps = ["com.slack.Slack", "com.spotify.Client", "us.zoom.Zoom"];

export function checkLauncher(id: string, desktop: string) {
  const entry = desktop.split(/^\[Desktop Entry\]\s*$/m)[1]?.split(/^\[/m)[0] ?? "";
  const exec = entry.match(/^Exec=(.+)$/m)?.[1].split(/\s+/) ?? [];
  assert.ok(entry.split(/\r?\n/).includes("X-Flatpak=" + id), id + " missing export marker");
  assert.ok(
    ["/usr/bin/flatpak", "flatpak"].includes(exec[0]) && exec[1] === "run" && exec.includes(id),
    id + " missing Flatpak launch command",
  );
}

if (import.meta.main) {
  assert.equal(process.argv[2], "--disposable-vm");
  assert.equal(process.getuid?.(), 0);
  assert.equal(execFileSync("systemd-detect-virt", { encoding: "utf8" }).trim(), "kvm");
  const flatpak = (...args: string[]) =>
    execFileSync("flatpak", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }).trim();
  const available = new Set(
    flatpak("remote-ls", "--system", "--app", "--columns=application", "flathub").split("\n"),
  );
  const before = new Set(flatpak("list", "--system", "--app", "--columns=application").split("\n"));
  const check = (id: string) => {
    assert.equal(flatpak("info", "--system", "--show-origin", id), "flathub");
    checkLauncher(
      id,
      readFileSync("/var/lib/flatpak/exports/share/applications/" + id + ".desktop", "utf8"),
    );
    const commit = flatpak("info", "--system", "--show-commit", id);
    assert.match(commit, /^[a-f0-9]{64}$/);
    return commit;
  };

  for (const id of apps) {
    assert.ok(available.has(id), id + " missing on Flathub");
    assert.ok(!before.has(id), id + " already deployed, use a clean guest");
  }
  for (const id of apps) {
    try {
      console.log(flatpak("install", "--system", "--noninteractive", "flathub", id));
      const commit = check(id);
      console.log(id, "deployed", commit);
      console.log(flatpak("install", "--system", "--noninteractive", "flathub", id));
      assert.equal(check(id), commit);
      console.log(id, "repeat unchanged");
      console.log(flatpak("update", "--system", "--noninteractive", id));
      console.log(id, "after update", check(id));
    } catch (error) {
      console.error(id, error);
      process.exitCode = 1;
    }
  }
}
