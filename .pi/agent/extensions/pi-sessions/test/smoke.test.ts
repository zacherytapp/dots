import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, symlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Opt-in: uses the installed Pi and an isolated tmux server; no model calls.
test(
  "manage two live terminals and resume a saved session",
  { skip: !process.env.PI_SESSIONS_SMOKE },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "pi-sessions-"));
    const socket = join(root, "tmux");
    // Exercise the tmux fallback even when the test runner is inside Herdr Core.
    delete process.env.HC_TERMINAL_ID;
    const tmux = (...args: string[]) =>
      execFileSync("tmux", ["-S", socket, ...args], { encoding: "utf8", cwd: root });
    let stopRemote: (() => void) | undefined;
    t.after(() => {
      stopRemote?.();
      try {
        tmux("kill-server");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
    writeFileSync(join(root, "settings.json"), JSON.stringify({ defaultProjectTrust: "never" }));
    mkdirSync(join(root, "extensions"));
    symlinkSync(resolve(import.meta.dirname, ".."), join(root, "extensions/pi-sessions"));
    writeFileSync(
      join(root, "extensions/demo.ts"),
      `export default function(pi) {
    pi.registerCommand('work', { handler: async () => {
      pi.events.emit('pi-sessions:children', {count: 3});
    }});
    pi.registerCommand('demo', { handler: async (_, ctx) => {
      pi.events.emit('pi-sessions:children', {count: 3});
      await ctx.ui.confirm('Continue demo?', 'Confirm');
      pi.events.emit('pi-sessions:children', {count: 0});
    }});
  }`,
    );
    const dir = join(root, "sessions", "--test--");
    mkdirSync(dir, { recursive: true });
    const timestamp = new Date().toISOString();
    writeFileSync(
      join(dir, "test.jsonl"),
      [
        { type: "session", version: 3, id: "test", cwd: root, timestamp },
        {
          type: "message",
          id: "a",
          parentId: null,
          timestamp,
          message: { role: "user", content: "Archived", timestamp: Date.now() },
        },
        { type: "session_info", id: "b", parentId: "a", name: "Archived", timestamp },
      ]
        .map((entry) => JSON.stringify(entry))
        .join("\n") + "\n",
    );
    const keys = (...args: string[]) => tmux("send-keys", ...args);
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
      "Alpha",
    );
    await expect(/• Alpha/);
    keys("a", "b", "Left", "c");
    await expect(/acb/);
    keys("C-e", "C-u", "Left");
    await expect(/Archived.*stopped/);
    keys("n");
    await expect(/\/pi-sessions-[^•\n]*\n0\.0%/);
    keys("fresh editor");
    await expect(/fresh editor/);
    keys("C-u");
    keys("/work", "Enter");
    await sleep(250);
    await expect(/← Sessions · 0 waiting · 0 working/);
    tmux("last-window");
    await expect(/← Sessions · 0 waiting · 1 working/);
    tmux("last-window");
    keys("/demo", "Enter");
    await expect(/Continue demo/);
    tmux("last-window");
    await expect(/← Sessions · 1 waiting · 0 working/);
    keys("/sessions", "Enter");
    await expect(/waiting.*\s3\s/);
    keys("Up", "Enter");
    await expect(/Continue demo/);
    keys("Escape");
    await sleep(300);
    tmux("last-window");
    await expect(/← Sessions · 0 waiting · 0 working/);
    tmux("last-window");
    keys("Left");
    await expect(/2 idle/);
    await expect(/Archived.*stopped/);
    keys("Up", "Enter");
    await expect(/• Archived/);
    assert.equal(tmux("list-windows").trim().split("\n").length, 3);
    keys("/find Archived", "Enter");
    await expect(/Current session.*1\/1/);
    keys("Escape");
    await sleep(150);
    keys("/find-all u: Archived", "Enter");
    await expect(/All sessions.*1\/1/);
    keys("C-s");
    await expect(/Current session.*1\/1/);
    keys("Escape");
    await sleep(150);
    keys("Left");
    await expect(/π Sessions.*\n/);
    keys("/");
    await expect(/All sessions.*1\/1/);
    keys("Escape");

    // Emulate a plain terminal. A detached tmux session would leave Alpha visible.
    tmux(
      "new-window",
      "env",
      "-u",
      "TMUX",
      "-u",
      "TMUX_PANE",
      `TMUX_TMPDIR=${root}`,
      "pi",
      "--agent-dir",
      root,
      "--name",
      "Plain",
    );
    await expect(/• Plain/);
    keys("Left");
    await expect(/π Sessions/);
    assert.match(tmux("capture-pane", "-p").split("\n").at(-2)!, /Esc close/);
    // A plain terminal can enter an existing tmux session and detach back to Plain.
    keys("Escape");
    await sleep(200);
    const remote = (...args: string[]) =>
      execFileSync("tmux", ["-L", "default", "-f", "/dev/null", ...args], {
        cwd: root,
        env: { ...process.env, TMUX: undefined, TMUX_TMPDIR: root },
      });
    remote("new-session", "-d", "-s", "other", "pi", "--agent-dir", root, "--name", "Remote");
    stopRemote = () => remote("kill-server");
    keys("Left");
    await expect(/Remote.*idle/);
    for (let i = 0; i < 6 && !/› .*Remote/.test(tmux("capture-pane", "-p")); i++) {
      keys("Down");
      await sleep(150);
    }
    await expect(/› .*Remote/);
    keys("Enter");
    await expect(/• Remote/);
    keys("C-b", "d");
    await expect(/• Plain/);
    keys("Left");
    await expect(/π Sessions/);
    keys("n");
    await expect(/\/pi-sessions-[^•\n]*\n0\.0%/);
    keys("ready to type");
    await expect(/ready to type/);
    assert.doesNotMatch(tmux("capture-pane", "-p"), /• Plain|tmux attach|π Sessions/);
  },
);
