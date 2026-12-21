import assert from "node:assert/strict";
import { test } from "node:test";
import { desktopSession, seedGnome } from "./preferences.ts";

test("GNOME seeding skips overrides, unavailable schemas and preview writes", () => {
  assert.equal(desktopSession("ubuntu:GNOME"), "gnome");
  assert.equal(desktopSession("Hyprland"), "hyprland");
  assert.equal(desktopSession("KDE"), "other");
  const query = (cmd: string, args: readonly string[] = []) => ({
    status: 0,
    stderr: "",
    stdout:
      cmd === "dconf"
        ? args[1]?.endsWith("show-banners")
          ? "false"
          : ""
        : args.includes("show-screenshot-ui")
          ? "false"
          : "true",
  });
  const writes: string[] = [];
  const write = (_cmd: string, args: readonly string[] = []) => {
    writes.push(args.join(" "));
  };
  seedGnome([], false, query, write);
  assert.deepEqual(writes, []);
  seedGnome([], true, query, write);
  assert.match(writes.join(" "), /lock-enabled true/);
  assert.match(writes.join(" "), /<Super><Shift>Q/);
  assert.doesNotMatch(writes.join(" "), /show-banners|screenshot|cursor-theme|icon-theme/);
});
