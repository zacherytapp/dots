// Uses the installed Pi loader and subagent preflight, without any model calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { homedir, tmpdir } from "node:os";
import {
  existsSync,
  realpathSync,
  readFileSync,
  mkdtempSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const agentDir = join(homedir(), ".pi", "agent");
const version = readFileSync(join(agentDir, "install", "current-version"), "utf8").trim();
const host = join(
  agentDir,
  "install",
  "releases",
  version,
  "node_modules",
  "@earendil-works",
  "pi-coding-agent",
);
const aliases = new Map(
  ["pi-ai", "pi-agent-core", "pi-coding-agent", "pi-tui"].map((name) => {
    return [
      `@earendil-works/${name}`,
      pathToFileURL(join(dirname(host), name, "dist/index.js")).href,
    ];
  }),
);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (aliases.has(specifier)) {
      return { url: aliases.get(specifier), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { loadExtensions, createExtensionRuntime } = await import(
  pathToFileURL(join(host, "dist/core/extensions/loader.js"))
);
const extensionPath = fileURLToPath(new URL("./index.ts", import.meta.url));

const { createEventBus } = await import(pathToFileURL(join(host, "dist/core/event-bus.js")));

async function harness(t) {
  const messages = [];
  const logs = [];
  const cwd = mkdtempSync(join(tmpdir(), "pi-shell integration-"));
  const runtime = createExtensionRuntime();
  runtime.sendMessage = (message, options) => messages.push({ message, options });
  const events = createEventBus();
  const loaded = await loadExtensions([extensionPath], cwd, events, runtime);
  assert.deepEqual(loaded.errors, []);
  const extension = loaded.extensions[0];
  const tool = extension.tools.get("background_task").definition;
  const ctx = {
    cwd,
    hasUI: false,
    mode: "print",
    ui: new Proxy(
      {},
      {
        get() {
          throw new Error("Unexpected UI call in child");
        },
      },
    ),
  };
  const shutdown = async () => {
    for (const handler of extension.handlers.get("session_shutdown") ?? [])
      await handler({ type: "session_shutdown", reason: "quit" }, ctx);
  };
  t.after(async () => {
    await shutdown();
    for (const log of logs) rmSync(dirname(log), { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  });
  return {
    cwd,
    events,
    messages,
    extension,
    shutdown,
    async call(params, signal) {
      const result = await tool.execute("test-call", params, signal, undefined, ctx);
      if (params.action === "start" || params.action === "monitor") logs.push(result.details.log);
      return result.details;
    },
  };
}

test("Pi loads the tool and commands; headless child executes a real shell script", async (t) => {
  const child = await harness(t);
  assert.deepEqual([...child.extension.commands.keys()], ["bg", "monitor", "tasks"]);
  writeFileSync(
    join(child.cwd, "check.sh"),
    'printf "script stdout\\n"; printf "script stderr\\n" >&2\n',
  );
  const job = await child.call({ action: "start", command: "bash ./check.sh", notify: false });
  assert.equal(job.timeoutMs, 1800000);
  const output = await child.call({ action: "wait", id: job.id });
  assert.equal(output.status, "completed");
  assert.match(output.output, /script stdout/);
  assert.match(output.output, /script stderr/);
  assert.equal(child.messages.length, 1);
  assert.equal(child.messages[0].options.triggerTurn, false);
});

test("a failed job publishes only its ID even when it does not wake the agent", async (t) => {
  const child = await harness(t);
  const failures = [];
  child.events.on("background-tasks:failed", (event) => failures.push(event));
  const job = await child.call({ action: "start", command: "exit 9", notify: false });
  await child.call({ action: "wait", id: job.id });
  assert.deepEqual(failures, [{ id: job.id }]);
});

test("monitor notifications wake the owning child, and shutdown is silent and isolated", async (t) => {
  const parent = await harness(t);
  const child = await harness(t);
  const watch = await child.call({ action: "monitor", command: "printf 'event\\n'", notify: true });
  await child.call({ action: "wait", id: watch.id });
  assert.ok(
    child.messages.some(
      ({ message, options }) => message.customType === "background-monitor" && options.triggerTurn,
    ),
  );
  assert.equal(parent.messages.length, 0);
  const parentJob = await parent.call({ action: "start", command: "sleep 60", notify: false });
  const childJob = await child.call({ action: "start", command: "sleep 60" });
  await assert.rejects(
    parent.call({ action: "output", id: childJob.id }),
    /Unknown task in this session/,
  );
  const beforeShutdown = child.messages.length;
  await child.shutdown();
  assert.equal(child.messages.length, beforeShutdown);
  assert.throws(() => process.kill(-childJob.pid, 0), { code: "ESRCH" });
  assert.equal((await parent.call({ action: "output", id: parentJob.id })).status, "running");
});

test("installed subagent preflight includes provider and tool for shell-capable roles only", async (t) => {
  const preflight = join(agentDir, "npm/node_modules/pi-subagents/src/api/preflight.js");
  if (!existsSync(preflight)) return t.skip("Optional pi-subagents package not installed");
  const { resolveSubagentLaunchContract } = await import(pathToFileURL(preflight));
  for (const agent of ["worker", "scout", "oracle", "delegate", "reviewer"]) {
    const result = await resolveSubagentLaunchContract({
      agent,
      cwd: homedir(),
      agentScope: "user",
      context: "fresh",
      task: "Inspect background shell tool availability; do not launch an agent",
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(
      result.contract.tools.effectiveAllowlist.includes("background_task"),
      agent !== "reviewer",
    );
    const guardrails = fileURLToPath(new URL("../pi-guardrails/index.ts", import.meta.url));
    assert.ok(
      result.contract.tools.configuredExtensions.some((path) => realpathSync(path) === guardrails),
    );
    assert.ok(
      result.contract.tools.configuredExtensions.some(
        (path) => realpathSync(path) === extensionPath,
      ),
    );
  }
});
