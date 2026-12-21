import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { desktopFiles, seed } from "./host.ts";
import { setupHostname } from "./lib/profiles.ts";
import { exportWalls } from "./wallpapers.ts";

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "dots-host-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

test("keep hostname unless a profile or hostname is explicitly selected", () => {
  assert.equal(setupHostname({}), "");
  assert.equal(setupHostname({ SETUP_PROFILE: "behemoth" }), "behemoth");
  assert.equal(setupHostname({ SETUP_PROFILE: "behemoth", SETUP_HOSTNAME: "other" }), "other");
  assert.throws(() => setupHostname({ SETUP_PROFILE: "unknown" }));
});

test("desktop seeding respects local files, unavailable apps and the fallback wallpaper", (t) => {
  const home = fixture(t);
  const config = join(home, "config");
  const plan = () => desktopFiles("behemoth", home, config, home, [home], "hyprland");
  const mime = join(config, "mimeapps.list");
  const state = join(home, "noctalia/settings.toml");
  assert.ok(!plan().has(state) && !plan().has(mime));
  mkdirSync(join(home, "Pictures/walls"), { recursive: true });
  writeFileSync(join(home, "Pictures/walls/gruvbox1.png"), "image");
  writeFileSync(join(home, "zen.desktop"), "");
  assert.match(plan().get(state)!, /Pictures\/walls\/gruvbox1.png/);
  assert.match(plan().get(mime)!, /text\/html=zen.desktop/);
  assert.doesNotMatch(plan().get(mime)!, /dolphin/);
  seed(plan(), false);
  assert.ok(!existsSync(config));
  mkdirSync(config);
  symlinkSync("missing", mime);
  seed(plan(), true);
  assert.ok(!existsSync(mime));
  writeFileSync(state, "local");
  seed(plan(), true);
  assert.equal(readFileSync(state, "utf8"), "local");
  assert.match(
    readFileSync(join(config, "autostart/remmina-applet.desktop"), "utf8"),
    /Exec=remmina -i/,
  );
});

test("wallpaper export verifies blobs, keeps existing files and rejects symlinks", (t) => {
  const home = fixture(t);
  const path = join(home, "sub/wall");
  const manifest = "100644 blob e69de29bb2d1d6434b8b29ae775ad8c2e48c5391\tsub/wall\0";
  const run = (apply: boolean) => exportWalls(home, apply, manifest, () => Buffer.alloc(0));
  assert.equal(run(false).missing, 1);
  assert.ok(!existsSync(path));
  assert.throws(() => exportWalls(home, true, manifest, () => Buffer.from("bad")), /mismatch/);
  assert.equal(run(true).missing, 1);
  assert.equal(run(true).missing, 0);
  writeFileSync(path, "custom");
  assert.throws(() => run(true), /mismatch/);
  assert.equal(readFileSync(path, "utf8"), "custom");
  rmSync(path);
  symlinkSync("missing", path);
  assert.throws(() => run(true), /regular file/);
});

test("GNOME uses Nautilus and installed Firefox variants without Noctalia or Hyprland", (t) => {
  const home = fixture(t);
  for (const id of ["org.gnome.Nautilus", "org.kde.dolphin", "com.mitchellh.ghostty"])
    writeFileSync(join(home, id + ".desktop"), "");
  for (const id of ["firefox-esr", "firefox_firefox", "org.mozilla.firefox", "firefox"]) {
    const file = join(home, id + ".desktop");
    writeFileSync(file, "");
    const plan = desktopFiles("behemoth", home, home, home, [home], "gnome");
    const mime = plan.get(join(home, "mimeapps.list"))!;
    assert.ok(mime.includes("x-scheme-handler/https=" + id + ".desktop;"));
    assert.match(mime, /Nautilus/);
    assert.doesNotMatch(mime, /dolphin/);
    assert.match(plan.get(join(home, "xdg-terminals.list"))!, /ghostty/);
    assert.ok(![...plan.keys()].some((path) => /hypr|noctalia/.test(path)));
    rmSync(file);
  }
});
