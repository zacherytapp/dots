import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import test from "node:test";

test(
  "handoff keeps the parent active and seeds a named Pi in a detached window",
  { skip: !process.env.PI_SESSIONS_SMOKE },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "pi-test-"));
    // Exercise the tmux fallback even when the test runner is inside Herdr Core.
    delete process.env.HC_TERMINAL_ID;
    const tmux = (...args: string[]) =>
      execFileSync("tmux", ["-S", join(root, "sock"), ...args], { encoding: "utf8", cwd: root });
    t.after(() => {
      try {
        tmux("kill-server");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
    writeFileSync(join(root, "settings.json"), JSON.stringify({ defaultProjectTrust: "never" }));
    mkdirSync(join(root, "extensions"));
    symlinkSync(resolve(import.meta.dirname, ".."), join(root, "extensions/pi-sessions"));
    // Stub summary generation and consume the child's first input before inference.
    writeFileSync(
      join(root, "extensions/fixture.ts"),
      `
    import { writeFileSync } from 'node:fs';
    export default function(pi) {
      pi.on('session_start', (_, ctx) => {
        ctx.modelRegistry.complete = async (model, request) => {
          if (JSON.parse(request.messages[0].content).focus === 'fail') return { stopReason: 'error' };
          writeFileSync('summary-request', request.messages[0].content);
          await new Promise(resolve => setTimeout(resolve, 1000));
          return { provider: model.provider, model: model.id, stopReason: 'stop',
            usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: {input:0,output:0,cacheRead:0,cacheWrite:0,total:0} },
            content: [{type:'text', text:'Verify changes\\n## Task\\nTest $(touch unexpected) and $HOME literally. password=fakeSecret'}] };
        };
      });
      pi.registerCommand('seed', {handler: async () => pi.sendMessage({customType:'context', content:'Prior decision API_KEY=fakeValue' , display:true})});
      pi.on('input', (e, ctx) => {
        if (e.text.startsWith('/')) return;
        writeFileSync('received', JSON.stringify({text:e.text, name:ctx.sessionManager.getSessionName()}));
        return {action:'handled'};
      });
    }`,
    );
    tmux(
      "new-session",
      "-d",
      "-x",
      "120",
      "-y",
      "36",
      "pi",
      "--agent-dir",
      root,
      "--name",
      "Parent",
      "--model",
      "openai/gpt-4o",
    );
    async function expect(pattern: RegExp) {
      let text = "";
      for (let i = 0; i < 100; i++) {
        text = tmux("capture-pane", "-p");
        if (pattern.test(text)) return;
        await sleep(100);
      }
      assert.match(text, pattern);
    }
    await expect(/• Parent/);
    tmux("send-keys", "/seed", "Enter");
    await expect(/Prior decision/);
    tmux("send-keys", "/handoff fail", "Enter");
    await expect(/No session started/);
    assert.equal(tmux("list-windows").trim().split("\n").length, 1);
    tmux("send-keys", "/handoff verify changes", "Enter");
    await expect(/Preparing handoff/);
    tmux("send-keys", "still typing");
    await expect(/still typing/);
    await expect(/Started “Verify changes”/);
    await expect(/still typing/);
    assert.equal(tmux("list-windows").trim().split("\n").length, 2);
    const request = JSON.parse(readFileSync(join(root, "summary-request"), "utf8"));
    assert.match(request.history, /Prior decision API_KEY=\[redacted\]/);
    assert.equal(request.focus, "verify changes");
    const received = join(root, "received");
    for (let i = 0; i < 50 && !existsSync(received); i++) await sleep(100);
    const { name, text } = JSON.parse(readFileSync(received, "utf8"));
    assert.equal(name, "Verify changes");
    assert.ok(text.includes("$(touch unexpected) and $HOME"));
    assert.doesNotMatch(text, /Prior decision|fakeSecret/);
    assert.equal(existsSync(join(root, "unexpected")), false);
    assert.equal(existsSync(text.match(/<file name="([^"]+)"/)[1]), false);
  },
);
