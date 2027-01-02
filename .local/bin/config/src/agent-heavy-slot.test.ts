import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

const SLOT = resolve(".local/bin/agent-heavy-slot");
const PRELOAD = resolve(".config/agents/node-heavy-slot.cjs");
const skip = spawnSync("flock", ["--version"]).status === 0 ? false : "needs flock";

/** A machine of its own: home, slot folder and gate folder. */
function machine(t: TestContext, env: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), "agent-heavy-slot-"));
  const gates = join(home, "gates");
  mkdirSync(gates);
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  symlinkSync(SLOT, join(home, ".local/bin/agent-heavy-slot"));
  const running: ChildProcess[] = [];
  t.after(async () => {
    for (const child of running) child.kill("SIGKILL");
    await sleep(50);
    rmSync(home, { recursive: true, force: true });
  });
  const {
    AGENT_HEAVY_SLOT_HELD: _,
    NODE_OPTIONS: __,
    NODE_TEST_CONTEXT: ___,
    ...own
  } = process.env;
  const full = { ...own, HOME: home, XDG_RUNTIME_DIR: home, DONECORE_SLOT_DIR: gates, ...env };
  const start = (command: string, args: string[], extra: Record<string, string> = {}) => {
    const child = spawn(command, args, { env: { ...full, ...extra }, stdio: "ignore" });
    running.push(child);
    return child;
  };
  /** Starts a run that leaves a file when it is admitted and then stays. */
  const run = (name: string) => {
    start(SLOT, ["--exec", "bash", "-c", `touch ${join(home, name)}; exec sleep 30`]);
    return () => existsSync(join(home, name));
  };
  return { home, gates, full, start, run };
}

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await sleep(50);
  }
  assert.fail(`never happened: ${what}`);
}

test("runs share the budget and the next one starts when one ends", { skip }, async (t) => {
  const { start, home, run } = machine(t, { AGENT_HEAVY_SLOTS: "2" });
  const first = start(SLOT, ["--exec", "bash", "-c", `touch ${home}/a; exec sleep 30`]);
  await until(() => existsSync(join(home, "a")), "first run");
  await until(run("b"), "second run");
  const third = run("c");
  await sleep(1500);
  assert.equal(third(), false);
  first.kill("SIGKILL");
  await until(third, "third run after the first ended");
});

test("runs started together never pass the limit", { skip }, async (t) => {
  const { run } = machine(t, { AGENT_HEAVY_SLOTS: "3" });
  const runs = Array.from({ length: 8 }, (_, i) => run(`r${i}`));
  await until(() => runs.filter((up) => up()).length === 3, "three runs");
  await sleep(1500);
  assert.equal(runs.filter((up) => up()).length, 3);
});

test(
  "a gate takes room from the budget",
  { skip: skip || (availableParallelism() < 16 && "needs 16 processors") },
  async (t) => {
    const { gates, start, run } = machine(t, { AGENT_HEAVY_CPUS: "16" });
    writeFileSync(join(gates, "1.lock"), "");
    start("flock", ["-o", join(gates, "1.lock"), "sleep", "30"]);
    await sleep(300);
    const runs = Array.from({ length: 4 }, (_, i) => run(`r${i}`));
    await until(() => runs.filter((up) => up()).length === 2, "two runs beside the gate");
    await sleep(1500);
    assert.equal(runs.filter((up) => up()).length, 2);
  },
);

test(
  "the command's exit code and output come through, and a nested run doesn't wait",
  { skip },
  (t) => {
    const { full } = machine(t, { AGENT_HEAVY_SLOTS: "1" });
    const result = spawnSync(SLOT, [SLOT, "bash", "-c", "echo hi; exit 7"], {
      env: full,
      encoding: "utf8",
    });
    assert.equal(result.status, 7);
    assert.equal(result.stdout, "hi\n");
  },
);

test("a process the command leaves behind doesn't keep the slot", { skip }, async (t) => {
  const { full, run, home } = machine(t, { AGENT_HEAVY_SLOTS: "1" });
  const left = `(sleep 20 >/dev/null 2>&1 & echo $! > ${home}/pid)`;
  spawnSync(SLOT, ["bash", "-c", left], { env: full });
  await until(run("next"), "run after one that left a process behind");
  process.kill(Number(readFileSync(join(home, "pid"), "utf8")));
});

/** Runs a fake test runner through its link in .bin and says whether it held a slot. */
function held(t: TestContext, path: string, args: string[]) {
  const { home, full } = machine(t, { AGENT_HEAVY_SLOTS: "4" });
  const file = join(home, "node_modules", path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(
    file,
    `console.log(JSON.stringify([process.env.AGENT_HEAVY_SLOT_HELD ?? null, process.argv.slice(2), process.execArgv]));
     process.exitCode = 3;`,
  );
  const bin = join(home, "node_modules/.bin", basename(path));
  mkdirSync(join(bin, ".."));
  symlinkSync(file, bin);
  const result = spawnSync(process.execPath, ["--no-warnings", bin, ...args], {
    env: { ...full, NODE_OPTIONS: `--require=${PRELOAD}` },
    encoding: "utf8",
  });
  assert.equal(result.status, 3, result.stderr);
  const [slot, argv, execArgv] = JSON.parse(result.stdout);
  assert.deepEqual(argv, args);
  assert.deepEqual(execArgv, ["--no-warnings"]);
  return slot === "1";
}

test("test runners queue with their arguments intact", { skip }, (t) => {
  assert.equal(held(t, "vitest/vitest.mjs", ["run", "src/a b.test.ts"]), true);
  assert.equal(held(t, "jest/bin/jest.js", ["--silent", "a b.test.ts"]), true);
  assert.equal(held(t, "playwright/cli.js", ["test", "--grep", "x y"]), true);
  assert.equal(held(t, "@playwright/test/cli.js", ["test"]), true);
});

test("looking, watching and other programs don't queue", { skip }, (t) => {
  assert.equal(held(t, "vitest/vitest.mjs", ["watch"]), false);
  assert.equal(held(t, "jest/bin/jest.js", ["--listTests"]), false);
  assert.equal(held(t, "playwright/cli.js", ["install", "chromium"]), false);
  assert.equal(held(t, "eslint/bin/cli.js", ["."]), false);
});

test("Go uses disk scratch for heavy agent jobs and respects custom directories", { skip }, (t) => {
  const { home } = machine(t);
  const bin = join(home, "tools");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "go"),
    '#!/bin/sh\nprintf "%s|%s|%s" "$GOTMPDIR" "$TMPDIR" "$AGENT_HEAVY_SLOT_HELD"\n',
    { mode: 0o755 },
  );
  const run = (cmd: string, extra: Record<string, string>) => {
    const result = spawnSync(resolve(".local/bin/go"), [cmd], {
      encoding: "utf8",
      env: {
        HOME: home,
        PATH: bin + ":/usr/bin:/bin",
        XDG_RUNTIME_DIR: home,
        AGENT_GO_MEMORY_MAX: "0",
        CGO_ENABLED: "0",
        ...extra,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  assert.equal(run("test", {}), "||");
  assert.equal(run("version", { CODEX_THREAD_ID: "id" }), "||");
  const scratch = join(home, ".cache/agent-go-tmp");
  for (const agent of ["CLAUDECODE", "CODEX_THREAD_ID", "PI_SESSION_ID", "T3CODE_THREAD_ID"]) {
    assert.equal(run("test", { [agent]: "id", TMPDIR: "/tmp" }), [scratch, scratch, "1"].join("|"));
  }
  assert.equal(
    run("test", { PI_SESSION_ID: "id", TMPDIR: home, GOTMPDIR: bin }),
    [bin, home, "1"].join("|"),
  );
});

test("standalone Claude loads one shared MCP file while the T3 SDK supplies its own", (t) => {
  const { home } = machine(t);
  const root = join(home, ".config/agents");
  mkdirSync(root, { recursive: true });
  const file = join(root, "claude-mcp.json");
  writeFileSync(file, "{}");
  writeFileSync(join(home, "claude"), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
  const run = (args: string[], t3: boolean) => {
    const result = spawnSync(resolve(".config/agents/bin/claude"), args, {
      encoding: "utf8",
      env: {
        HOME: home,
        PATH: resolve(".config/agents/bin") + ":" + home + ":/bin:/usr/bin",
        T3CODE_THREAD_ID: t3 ? "id" : "",
      },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split("\n");
  };
  const sdk = ["--input-format", "stream-json"];
  assert.deepEqual(run(sdk, true), sdk);
  assert.deepEqual(run(sdk, false), [...sdk, "--mcp-config=" + file]);
  assert.deepEqual(run(["-p", "example"], true), ["-p", "example", "--mcp-config=" + file]);
  assert.deepEqual(run(["--strict-mcp-config"], false), ["--strict-mcp-config"]);
  assert.deepEqual(run(["auth", "login"], false), ["auth", "login"]);
  assert.deepEqual(run(["agents"], false), ["agents", "--mcp-config=" + file]);
  assert.deepEqual(run(["auth is broken"], false), ["auth is broken", "--mcp-config=" + file]);
});
