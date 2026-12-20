import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, symlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

test(
  "Herdr Core takes precedence over tmux and detaching keeps Pi alive",
  {
    skip: !process.env.PI_SESSIONS_CORE_SMOKE || !process.env.HC_TERMINAL_ID,
  },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "pi-core-"));
    const run = (cmd: string, ...args: string[]) =>
      execFileSync(cmd, args, { cwd: root, encoding: "utf8" });
    const tmux = (...args: string[]) => run("tmux", "-S", join(root, "sock"), ...args);
    const children = () =>
      JSON.parse(run("hc", "ls", "--json")).terminals.filter(
        (term: { cwd: string }) => term.cwd === root,
      );
    t.after(() => {
      tmux("kill-server");
      for (const { address } of children()) {
        run("hc", "kill", address);
        run("hc", "rm", address);
      }
      rmSync(root, { recursive: true, force: true });
    });
    mkdirSync(join(root, "extensions"));
    symlinkSync(resolve(import.meta.dirname, ".."), join(root, "extensions/pi-sessions"));
    writeFileSync(join(root, "settings.json"), JSON.stringify({ defaultProjectTrust: "never" }));
    async function expect(pattern: RegExp) {
      let text = "";
      for (let i = 0; i < 100; i++) {
        text = tmux("capture-pane", "-p");
        if (pattern.test(text)) return;
        await sleep(100);
      }
      assert.match(text, pattern);
    }
    tmux(
      "new-session",
      "-d",
      "-x",
      "110",
      "-y",
      "26",
      "pi",
      "--agent-dir",
      root,
      "--name",
      "Parent",
    );
    await expect(/• Parent/);
    tmux("send-keys", "Left");
    await expect(/π Sessions/);
    tmux("send-keys", "n");
    await expect(/pi-core-[^•\n]*\n0\.0%/);
    assert.equal(children().length, 1);
    assert.equal(tmux("list-windows").trim().split("\n").length, 1);
    const child = children()[0].address;
    tmux("send-keys", "/name Child", "Enter");
    await expect(/• Child/);
    tmux("send-keys", "C-\\");
    await expect(/• Parent/);
    tmux("send-keys", "Left");
    await expect(/Child.*idle/);
    if (!/› .*Child/.test(tmux("capture-pane", "-p"))) tmux("send-keys", "Down");
    await expect(/› .*Child/);
    tmux("send-keys", "Enter");
    await expect(/• Child/);
    assert.deepEqual(
      children().map((term: { address: string }) => term.address),
      [child],
    );
  },
);
