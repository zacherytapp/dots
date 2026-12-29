import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { decide } from "./agent-guard.ts";
import { install } from "./install-agent-guards.ts";
import plugin from "./opencode-guard.ts";

const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });
const run = (command: string) => ({
  toolCall: { name: "run_command", args: { CommandLine: command } },
});
test("Codex asks once and never offers to override a denial", async () => {
  assert.deepEqual(await decide(bash("fdisk -l"), () => true), {});
  assert.match(
    JSON.stringify(await decide(bash("dd if=image of=$OUT"), () => false)),
    /Approval required/,
  );
  for (const event of [
    bash("dd if=image of=/dev/sda"),
    bash("opencode auth export"),
    bash("cat .env"),
    { tool_name: "apply_patch", tool_input: { command: "*** Add File: .env" } },
  ])
    assert.match(
      JSON.stringify(await decide(event, () => assert.fail())),
      /permissionDecision":"deny/,
    );
});
test("agy uses native decisions and handles mixed commands", async () => {
  assert.deepEqual(await decide(run("git status")), {});
  assert.match(JSON.stringify(await decide(run("fdisk -l"))), /force_ask/);
  for (const event of [
    run("fdisk -l; op read test"),
    run("git commit --no-verify"),
    { toolCall: { name: "read_file", args: { Path: "~/.ssh/id_demo" } } },
  ])
    assert.match(JSON.stringify(await decide(event)), /decision":"deny/);
});
test("prompt and result checks do not echo the credential", async () => {
  const fake = ["ghp_", "a1B2c3D4".repeat(4), "e5F6"].join("");
  for (const [event, expected] of [
    [{ hook_event_name: "UserPromptSubmit", prompt: fake }, "block"],
    [{ hookEventName: "PreInvocation", lastUserInput: fake }, "terminate"],
    [{ ...run("example"), hookEventName: "PostToolUse", result: fake }, "overwriteResult"],
    [{ ...bash("example"), hook_event_name: "PostToolUse", tool_response: fake }, "block"],
  ] as const) {
    const output = JSON.stringify(await decide(event));
    assert.ok(output.includes(expected), output);
    assert.ok(!output.includes(fake));
  }
});
test("OpenCode checks each resource and preserves existing asks", async () => {
  await plugin.setup({
    tool: {
      hook: async (_, callback) => {
        const fake = ["ghp_", "a1B2c3D4".repeat(4), "e5F6"].join("");
        const event = {
          status: "completed",
          tool: "shell",
          input: { command: "example" },
          result: { output: fake },
        };
        await callback(event);
        assert.ok(!event.result.output.includes(fake));
      },
    },
    location: { directory: process.cwd() },
    session: { hook: async (_, callback) => callback({ prompt: { text: "hello" } }) },
    permission: {
      hook: async (_, callback) => {
        const event = { action: "shell", resources: ["fdisk -l"], effect: "allow" as const };
        await callback(event);
        assert.equal(event.effect, "ask");
        event.resources = ["git status"];
        await callback(event);
        assert.equal(event.effect, "ask");
        event.resources = ["fdisk -l", "cat .env"];
        await callback(event);
        assert.equal(event.effect, "deny");
      },
    },
  });
});
test("Behemoth install preserves unrelated hooks and is repeatable", (t) => {
  const home = mkdtempSync(join(tmpdir(), "agent-hooks-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, ".codex"));
  const file = join(home, ".codex/hooks.json");
  const existing = { hooks: [{ command: "existing" }] };
  writeFileSync(file, JSON.stringify({ hooks: { PreToolUse: [existing] } }));
  install(home, true);
  install(home, true);
  const hooks = JSON.parse(readFileSync(file, "utf8")).hooks;
  assert.deepEqual(hooks.PreToolUse[0], existing);
  assert.equal(hooks.PreToolUse.length, 2);
  assert.equal(
    JSON.parse(readFileSync(join(home, ".gemini/config/hooks.json"), "utf8"))["behemoth-guard"]
      .PreToolUse.length,
    1,
  );
});
