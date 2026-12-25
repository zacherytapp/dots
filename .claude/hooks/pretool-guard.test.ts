import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { hookCommands } from "./hook-doctor.ts";
import { evaluate, GUARDS, mayTouchSalesforce, merge } from "./pretool-guard.ts";
import type { Guard } from "./pretool-guard.ts";

const dir = import.meta.dirname;
const root = mkdtempSync(join(tmpdir(), "pretool-guard-"));
const sfdx = join(root, "sfdx", "force-app");
mkdirSync(sfdx, { recursive: true });
writeFileSync(join(root, "sfdx", "sfdx-project.json"), "{}");
after(() => rmSync(root, { recursive: true, force: true }));

const bash = (command: string, extra = {}) => ({
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  permission_mode: "bypassPermissions",
  cwd: root,
  tool_input: { command },
  ...extra,
});
const specific = async (event: Record<string, unknown>, guards?: Guard[]) =>
  (await evaluate(event, guards))?.hookSpecificOutput as Record<string, any> | undefined;

describe("runs every guard", () => {
  const cases: [string, string, string][] = [
    ["cat .env", "deny", "bash-guard"],
    ["git commit --no-verify -m x", "deny", "git-guard"],
    [`curl -H 'Authorization: ${"Bear"}er ${"a1B2c3D4".repeat(4)}' x.dev`, "ask", "sensitive-data"],
    ["sf org delete scratch -o prod", "ask", "sf-cli-guard"],
    [`sf data query -o dev -q "SELECT SSN__c FROM Contact"`, "ask", "soql-guard"],
  ];
  for (const [command, decision, guard] of cases)
    test(guard, async () => {
      const out = await specific(bash(command));
      assert.equal(out?.permissionDecision, decision);
      assert.match(out?.permissionDecisionReason, new RegExp(guard));
    });

  test("ordinary commands pass silently", async () => {
    assert.equal(await evaluate(bash("git status && ls")), null);
  });
  test("other tools only get the guards meant for them", async () => {
    assert.equal(
      await evaluate(bash("", { tool_name: "Write", tool_input: { content: "cat .env" } })),
      null,
    );
  });
});

describe("Salesforce guards", () => {
  const loads = (event: Record<string, unknown>) => mayTouchSalesforce(event);
  test("stay unloaded for ordinary work", () => {
    assert.equal(loads(bash("git push origin feat/x && go test ./...")), false);
    assert.equal(
      loads(bash("", { tool_name: "mcp__forgejo__get_repo", tool_input: { owner: "a" } })),
      false,
    );
  });
  test("load in an SFDX project, from any folder below it", () => {
    assert.equal(loads(bash("git push", { cwd: sfdx })), true);
  });
  test("load outside one when the call mentions Salesforce or a query", () => {
    for (const command of [
      "sf project deploy start -o prod",
      "cd app\nsf project deploy start",
      "sfdx force:org:delete",
      "curl $URL/services/data/v60.0/query?q=x",
    ])
      assert.equal(loads(bash(command)), true, command);
    const query = {
      tool_name: "mcp__db__run",
      tool_input: { query: "select SSN__c from Contact" },
    };
    assert.equal(loads(bash("", query)), true);
  });
});

describe("merge", () => {
  const decision = (d: string, reason: string) => ({
    hookSpecificOutput: { permissionDecision: d, permissionDecisionReason: reason },
  });
  test("the strictest decision wins and every reason is kept", () => {
    const out = merge([
      decision("ask", "a"),
      { systemMessage: "m", hookSpecificOutput: { additionalContext: "c" } },
      decision("deny", "d"),
    ]);
    assert.deepEqual(out, {
      systemMessage: "m",
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "d\na",
        additionalContext: "c",
      },
    });
  });
  test("nothing in, nothing out", () => assert.equal(merge([]), null));
});

test("a broken guard is reported and the others still decide", async () => {
  const broken: Guard = {
    id: "broken",
    applies: () => true,
    load: () => Promise.reject(new Error("no such file")),
  };
  const out = await evaluate(bash("cat .env"), [broken, ...GUARDS]);
  assert.match(String(out?.systemMessage), /broken failed .* no such file/);
  assert.equal((out?.hookSpecificOutput as any).permissionDecision, "deny");
});

describe("as a process", () => {
  const run = (event: unknown, env = {}) => {
    const res = spawnSync(process.execPath, [join(dir, "pretool-guard.ts")], {
      input: JSON.stringify(event),
      encoding: "utf8",
      env: { ...process.env, CLAUDE_DISABLED_HOOKS: "", CLAUDE_HOOK_PROFILE: "", ...env },
    });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout ? JSON.parse(res.stdout) : null;
  };
  const skip = bash("git commit --no-verify -m x");
  test("denies", () => assert.equal(run(skip).hookSpecificOutput.permissionDecision, "deny"));
  test("one guard can still be disabled by its own id", () => {
    assert.equal(run(skip, { CLAUDE_DISABLED_HOOKS: "git-guard" }), null);
  });
  test("auto mode only warns", () => {
    const out = run({ ...skip, permission_mode: "auto" });
    assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
    assert.match(out.systemMessage, /warning only/);
  });
});

describe("settings.json", () => {
  const settings = JSON.parse(readFileSync(join(dir, "..", "settings.json"), "utf8"));
  const commands = hookCommands(settings);
  test("every hook script it names is in the repo", () => {
    const named = commands.flatMap((c) =>
      [...c.matchAll(/\.claude\/hooks\/([\w-]+\.ts)/g)].map((m) => m[1]!),
    );
    assert.ok(named.includes("pretool-guard.ts"));
    for (const file of named) assert.ok(existsSync(join(dir, file)), file);
  });
  test("one Bash call starts one guard process", () => {
    const guards = settings.hooks.PreToolUse.filter(
      (g: any) => !g.matcher || g.matcher === "*" || new RegExp(g.matcher).test("Bash"),
    )
      .flatMap((g: any) => g.hooks.map((h: any) => String(h.command)))
      .filter((c: string) => /hooks\/[\w-]+-guard\.ts/.test(c));
    assert.equal(guards.length, 1);
  });
  test("claude-companion hooks do nothing where the plugin isn't installed", () => {
    const companion = commands.filter((c) => c.includes("claude-companion"));
    assert.ok(companion.length > 0);
    for (const c of companion) {
      const res = spawnSync("/bin/sh", ["-c", c], {
        encoding: "utf8",
        env: { HOME: root, PATH: "/nonexistent" },
      });
      assert.deepEqual([res.status, res.stdout, res.stderr], [0, "", ""], c);
    }
  });
});
