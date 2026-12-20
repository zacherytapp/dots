import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Registry, type Row } from "../registry.ts";

const row: Row = {
  key: "/sessions/one.jsonl",
  name: "one",
  cwd: "/project",
  status: "working",
  children: 2,
  started: 1,
  updated: 2,
  pane: "%7",
  file: "/sessions/one.jsonl",
  pid: process.pid,
};

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "pi-registry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "rows");
  return { dir, registry: new Registry(dir) };
}

test("privately replaces each session record and ignores broken files", (t) => {
  const { dir, registry } = setup(t);
  assert.deepEqual(registry.list(), []);
  registry.write(row);
  const next = { ...row, status: "waiting" as const, updated: 3 };
  registry.write(next);
  const files = readdirSync(dir);
  assert.equal(files.length, 1);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, files[0])).mode & 0o777, 0o600);
  writeFileSync(join(dir, "bad.json"), "{");
  writeFileSync(join(dir, "invalid.json"), '{"row":{"key":"bad"}}');
  assert.deepEqual(new Registry(dir).list(), [next]);
  registry.write({ ...row, key: "another", status: "stopped" });
  assert.equal(registry.list().find((r) => r.key === "another")?.children, 0);
});

test("prefers live owners, then the most recent update, including after exit", async (t) => {
  const { registry } = setup(t);
  const child = spawn(process.execPath, ["-e", "process.stdin.resume()"]);
  t.after(() => {
    child.kill();
  });
  await once(child, "spawn");
  const newer = { ...row, pid: child.pid!, updated: 5 };
  registry.write(newer);
  registry.write(row);
  assert.deepEqual(registry.list(), [newer]);
  const exited = once(child, "exit");
  child.stdin.end();
  await exited;
  assert.deepEqual(registry.list(), [row]);
  registry.write({ ...row, status: "stopped", updated: 4 });
  assert.deepEqual(registry.list(), [{ ...newer, status: "stopped", children: 0 }]);
});

test("a reused PID does not make an old session live", (t) => {
  const { dir, registry } = setup(t);
  registry.write(row);
  const path = join(dir, readdirSync(dir)[0]);
  const record = JSON.parse(readFileSync(path, "utf8"));
  record.owner += "-previous";
  writeFileSync(path, JSON.stringify(record));
  assert.deepEqual(registry.list(), [{ ...row, status: "stopped", children: 0 }]);
});
