import assert from "node:assert/strict";
import { User } from "../lib/user.ts";
import {
  readFileSync,
  readlinkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { enableHexUnit, hexReady, localDictation } from "./dictation.ts";

const root = mkdtempSync(join(tmpdir(), "dictation-test-"));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
const fresh = () => join(root, String(n++));

function touch(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "");
}

test("enable the packaged Hex unit once and preserve custom units", () => {
  const home = fresh();
  const user = new User({
    home,
    name: "fixture",
    uid: process.getuid!(),
    gid: process.getgid!(),
    shell: "/bin/sh",
  });
  const vendor = join(home, "vendor");
  const local = join(home, ".config/systemd/user/hex.service");
  const link = join(dirname(local), "graphical-session.target.wants/hex.service");

  assert.throws(() => enableHexUnit(user, vendor), /missing/);
  touch(vendor);
  assert.equal(enableHexUnit(user, vendor), true);
  assert.equal(readlinkSync(link), vendor);
  assert.equal(enableHexUnit(user, vendor), false);
  rmSync(link);
  symlinkSync("../custom", link);
  assert.throws(() => enableHexUnit(user, vendor), /custom enablement/);
  assert.equal(readlinkSync(link), "../custom");
  touch(local);
  writeFileSync(local, "custom");
  assert.throws(() => enableHexUnit(user, vendor), /custom unit/);
  assert.equal(readFileSync(local, "utf8"), "custom");
});

test("Hex needs an installed model with no pending preparation or error", () => {
  const ready = { installed: true, preparing: null, error: null };
  assert.equal(hexReady(JSON.stringify({ model: ready })), true);
  for (const model of [
    null,
    {},
    { ...ready, installed: false },
    { ...ready, preparing: "download" },
    { ...ready, error: "failed" },
  ]) {
    assert.equal(hexReady(JSON.stringify({ model })), false);
  }
});

test("check global and app-specific Hex output settings", () => {
  const safe = { post_processing: { enabled: false }, transformations: [] };
  const settings = (global: unknown, modes: unknown[]) =>
    JSON.stringify({
      settings: [
        { key: "dictation_processing.default_mode", value: global },
        { key: "dictation_processing.modes", value: modes },
      ],
    });
  assert.equal(localDictation(settings(safe, [safe])), true);
  assert.equal(localDictation(settings({}, [])), false);
  assert.equal(
    localDictation(settings({ ...safe, post_processing: { enabled: true } }, [])),
    false,
  );
  assert.equal(localDictation(settings(safe, [{ ...safe, transformations: ["command"] }])), false);
});
