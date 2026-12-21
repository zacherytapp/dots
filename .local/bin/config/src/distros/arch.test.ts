// The pacman hook Exec line: what libalpm's word splitting and sh then see.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type Context, detectDistro, setupPath } from "../lib/context.ts";
import { read } from "../lib/files.ts";
import { cachyPackageDrift, multilibConfig, renderPaclistHook, vscodeExtensions } from "./arch.ts";

test("Arch derivatives share the Arch plan unless they have a dedicated plan", () => {
  const detect = (id: string, idLike: string[]) =>
    detectDistro({ id, idLike, prettyName: id, versionId: "" });
  assert.equal(detect("endeavouros", []), "arch");
  assert.equal(detect("derivative", ["arch"]), "arch");
  assert.equal(detect("cachyos", ["arch"]), "cachyos");
});

const TEMPLATE = `Exec = /usr/bin/runuser -u @USER@ -- /bin/sh -c 'grep -vxFf "$2/i" > "$1/a"' paclist @DIR@ @HOME@\n`;

test("quotes the dir as one Exec word", () => {
  assert.equal(
    renderPaclistHook(TEMPLATE, "/home/me/my dots/x", "me", "/home/me"),
    `Exec = /usr/bin/runuser -u me -- /bin/sh -c 'grep -vxFf "$2/i" > "$1/a"' paclist "/home/me/my dots/x" "/home/me"\n`,
  );
});

test("keeps single quotes and shell metacharacters out of the script", () => {
  const out = renderPaclistHook(TEMPLATE, "/home/me/it's $(x)", "me", "/home/me");
  assert.ok(out.endsWith(`paclist "/home/me/it's $(x)" "/home/me"\n`));
});

test("refuses what pacman can't pass through", () => {
  for (const dir of ['/a"b', "/a\\b", "/a\nb"]) {
    assert.throws(() => renderPaclistHook(TEMPLATE, dir, "me", "/home/me"));
    assert.throws(() => renderPaclistHook(TEMPLATE, "/x", "me", dir));
  }
  assert.throws(() => renderPaclistHook(TEMPLATE, "/x", "me; rm", "/home/me"));
});

test("package drift compares explicit packages across repositories without duplicates", () => {
  const drift = cachyPackageDrift(["1password", "git", "host-only", "host-only"]);
  assert.deepEqual(drift.snapshotOnly, ["host-only"]);
  assert.ok(drift.curatedOnly.includes("git-lfs"));
  assert.ok(!drift.curatedOnly.includes("git"));
});

test("gaming enables multilib once with or without the commented Arch template", () => {
  const extra = "[extra]\nInclude = /etc/pacman.d/mirrorlist\n";
  const active = extra + "\n[multilib]\nInclude = /etc/pacman.d/mirrorlist\n";
  assert.equal(multilibConfig(extra), active);
  assert.equal(multilibConfig(active), active);
  assert.equal(multilibConfig("#[multilib]\n#Include = /custom"), "[multilib]\nInclude = /custom");
  assert.throws(() => multilibConfig(extra + "#[multilib]\n#Server = local"));
  assert.throws(() => multilibConfig("[extra]\nServer = local"));
});

test("VS Code restores missing IDs only and checks the CLI result", () => {
  const [missing, ...present] = read(setupPath("vscode-extensions.txt"))!.trim().split(/\s+/);
  const installed = [...present.map((id) => id.toUpperCase()), "local.extra"];
  let attempts = 0;
  const user = {
    output: () => installed.join("\n"),
    run(cmd: string, args: string[]) {
      assert.equal(cmd, "code");
      assert.deepEqual(args, ["--install-extension", missing]);
      if (++attempts === 2) installed.push(missing!);
    },
  };
  const ctx = { user, pkg: { install: () => {} } } as unknown as Context;
  assert.throws(() => vscodeExtensions(ctx), /Missing VS Code extensions/);
  vscodeExtensions(ctx);
  vscodeExtensions(ctx);
  assert.equal(attempts, 2);
});
