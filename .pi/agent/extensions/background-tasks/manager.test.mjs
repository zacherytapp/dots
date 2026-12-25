import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TaskManager, cleanOutput } from "./manager.mjs";

function setup(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pi-background-test-"));
  const events = [];
  const manager = new TaskManager(dir, (...event) => events.push(event), options);
  t.after(async () => {
    await manager.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });
  return { manager, events };
}

test("returns immediately, records both output streams and completion", async (t) => {
  const { manager, events } = setup(t);
  const task = manager.start("sleep 0.1; printf hello; printf error >&2", tmpdir());
  assert.equal(task.status, "running");
  await manager.get(task.id).done;
  const output = manager.output(task.id);
  assert.equal(output.status, "completed");
  assert.equal(output.exitCode, 0);
  assert.equal(output.output, "helloerror");
  assert.equal(events.filter(([, finished]) => finished).length, 1);
});

test("reports failures, bounded output, and missing tasks", async (t) => {
  const { manager } = setup(t);
  const task = manager.start("printf 123456789; exit 7", tmpdir());
  await manager.get(task.id).done;
  const output = manager.output(task.id, 4);
  assert.equal(output.status, "failed");
  assert.equal(output.exitCode, 7);
  assert.equal(output.output, "6789");
  assert.equal(output.truncated, true);
  assert.throws(() => manager.output("missing"), /Unknown task/);
});

test("handles spawn errors without uncaught events", async (t) => {
  const { manager } = setup(t);
  const task = manager.start("true", "/this-directory-does-not-exist-pi-test");
  await manager.get(task.id).done;
  assert.equal(manager.output(task.id).status, "failed");
  assert.match(manager.output(task.id).error, /ENOENT/);
});

test("stop escalates for TERM-resistant process group; shutdown is idempotent", async (t) => {
  const { manager } = setup(t);
  const task = manager.start("trap '' TERM; printf ready; while true; do sleep 1; done", tmpdir());
  while (!manager.output(task.id).output) await new Promise((resolve) => setTimeout(resolve, 10));
  const stopped = await manager.stop(task.id);
  assert.equal(stopped.status, "stopped");
  // The kernel may need a scheduling tick to reap a killed descendant.
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      process.kill(-task.pid, 0);
    } catch (error) {
      assert.equal(error.code, "ESRCH");
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.throws(() => process.kill(-task.pid, 0), { code: "ESRCH" });
  await manager.shutdown();
  await manager.shutdown();
  assert.throws(() => manager.start("true", tmpdir()), /shutting down/);
});

test("monitor streams lines in bounded batches and flushes final fragments", async (t) => {
  const updates = [];
  const { manager } = setup(t, {
    monitorIntervalMs: 20,
    onMonitor: (task, text) => updates.push({ task, text }),
  });
  const task = manager.start("printf 'first\\n'; sleep 0.1; printf 'last'", tmpdir(), "watch", {
    monitor: true,
  });
  await manager.wait(task.id);
  assert.ok(
    updates.some((update) => update.text.includes("first") && update.task.status === "running"),
  );
  assert.ok(updates.some((update) => update.text.includes("last")));
  assert.equal(manager.output(task.id).output, "first\nlast");
});

test("monitor buffers are bounded under noisy output", async (t) => {
  const updates = [];
  const { manager } = setup(t, { onMonitor: (_task, text) => updates.push(text) });
  const task = manager.start("printf '%10000s' x; seq 1 10000", tmpdir(), "noisy", {
    monitor: true,
  });
  await manager.wait(task.id);
  assert.ok(updates.length > 0);
  assert.ok(updates.every((text) => text.length < 4200));
  assert.ok(updates.some((text) => text.includes("omitted/truncated")));
});

test("output limit caps disk usage and stops the process", async (t) => {
  const { manager } = setup(t, { maxOutputBytes: 1024 });
  const task = manager.start("yes lots-of-output", tmpdir());
  const result = await manager.wait(task.id);
  assert.equal(result.status, "stopped");
  assert.equal(result.stopReason, "output-limit");
  assert.equal(result.totalBytes, 1024);
});

test("deadline stops a job and monitor deadline is mandatory", async (t) => {
  const { manager } = setup(t);
  const task = manager.start("sleep 60", tmpdir(), "deadline", { timeoutMs: 40 });
  const result = await manager.wait(task.id);
  assert.equal(result.status, "stopped");
  assert.equal(result.stopReason, "timeout");
  assert.throws(
    () => manager.start("true", tmpdir(), "bad", { monitor: true, timeoutMs: 0 }),
    /timeoutMs/,
  );
});

test("wait timeout and cancellation do not stop the task or leak listeners", async (t) => {
  const { manager } = setup(t);
  const task = manager.start("sleep 60", tmpdir());
  assert.equal((await manager.wait(task.id, 10)).status, "running");
  const controller = new AbortController();
  const waiting = manager.wait(task.id, 30000, controller.signal);
  controller.abort();
  await assert.rejects(waiting, /Wait cancelled/);
  assert.equal(manager.output(task.id).status, "running");
  assert.equal(manager.get(task.id).events.listenerCount("done"), 0);
});

test("independent child/session managers cannot control each other’s jobs", async (t) => {
  const first = setup(t).manager;
  const second = setup(t).manager;
  const task = first.start("sleep 60", tmpdir());
  assert.equal(second.list().length, 0);
  await assert.rejects(second.stop(task.id), /Unknown task in this session/);
  await second.shutdown();
  assert.equal(first.output(task.id).status, "running");
});

test("terminal controls are stripped without corrupting Unicode or newlines", () => {
  assert.equal(cleanOutput("\u001b[31mhello 世界\u001b[0m\n\u0007"), "hello 世界\n");
  assert.equal(cleanOutput("\u001b]0;untrusted title\u0007safe"), "safe");
  assert.equal(cleanOutput("\u001b]8;;https://example.com\u001b\\link\u001b]8;;\u001b\\"), "link");
  assert.equal(cleanOutput("\u009d0;untrusted title\u009csafe"), "safe");
  assert.match(cleanOutput("\u001b]0;unterminated\nkept\u0007"), /\nkept$/);
});

test("shutdown stops concurrent running tasks", async (t) => {
  const { manager } = setup(t);
  manager.start("sleep 60", tmpdir());
  manager.start("sleep 60", tmpdir());
  await manager.shutdown();
  assert.ok(manager.list().every((task) => task.status === "stopped"));
});
