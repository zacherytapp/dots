import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";

function sandbox(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "dots-secrets-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function setup(t: TestContext) {
  const root = sandbox(t);
  const store = join(root, "credstore");
  const refs = join(root, "with-secrets");
  const encrypted = join(root, "credstore.encrypted");
  for (const dir of [store, refs, encrypted]) mkdirSync(dir, { mode: 0o700 });
  const local = join(store, "demo.env");
  const run = (name = "demo") =>
    spawnSync(
      resolve(".local/bin/with-secrets"),
      [
        name,
        "--",
        "bash",
        "-c",
        '[[ $DEMO == "literal \\$(false)" && -z ${OP_SERVICE_ACCOUNT_TOKEN+set} ]] && echo started',
      ],
      {
        encoding: "utf8",
        env: { HOME: root, XDG_CONFIG_HOME: root, PATH: root + ":/usr/bin:/bin" },
      },
    );
  return { root, store, refs, encrypted, local, run };
}

test("with-secrets parses literal values and keeps errors and service tokens private", (t) => {
  const { local, run } = setup(t);
  writeFileSync(local, 'OP_SERVICE_ACCOUNT_TOKEN=fixture\nexport DEMO="literal $(false)"', {
    mode: 0o600,
  });
  assert.equal(run().stdout, "started\n");
  writeFileSync(local, "DEMO=ok\nmalformed sentinel");
  const failure = run();
  assert.notEqual(failure.status, 0);
  assert.match(failure.stderr, /:2: expected KEY=value/);
  assert.doesNotMatch(failure.stderr, /sentinel/);
  assert.match(run("../demo").stderr, /invalid name/);
});

test("with-secrets rejects shared modes, symlinks and non-regular inputs", (t) => {
  const { store, local, run } = setup(t);
  writeFileSync(local, "DEMO=fixture", { mode: 0o600 });
  chmodSync(local, 0o640);
  assert.match(run().stderr, /chmod 600/);
  chmodSync(local, 0o600);
  chmodSync(store, 0o755);
  assert.match(run().stderr, /chmod 700/);
  chmodSync(store, 0o700);
  symlinkSync(local, join(store, "alias.env"));
  mkdirSync(join(store, "dir.env"));
  for (const name of ["alias", "dir"]) assert.match(run(name).stderr, /regular file/);
});

test("with-secrets checks references and both token sources before invoking helpers", (t) => {
  const { root, refs, store, encrypted, run } = setup(t);
  const file = join(refs, "demo.env");
  writeFileSync(file, "DEMO=op://fixture/item/field", { mode: 0o600 });
  chmodSync(file, 0o644);
  assert.match(run().stderr, /chmod 600/);
  chmodSync(file, 0o600);
  writeFileSync(
    join(root, "op"),
    `#!/bin/bash
[[ $OP_SERVICE_ACCOUNT_TOKEN == fixture ]] || exit 1
export DEMO='literal $(false)'
shift 4
exec "$@"
`,
    { mode: 0o700 },
  );
  for (const dir of [store, encrypted]) {
    const token = join(dir, "op-service-account");
    writeFileSync(token, "fixture", { mode: 0o600 });
    chmodSync(token, 0o644);
    assert.match(run().stderr, /chmod 600/);
    chmodSync(token, 0o600);
    if (dir === store) assert.equal(run().stdout, "started\n");
  }
});

test("with-secrets caches op lookups privately and falls back to stale cache on op failure", (t) => {
  const { root, refs, store } = setup(t);
  const refsFile = join(refs, "demo.env");
  writeFileSync(refsFile, "DEMO=op://fixture/item/field\n", { mode: 0o600 });
  writeFileSync(join(store, "op-service-account"), "fixture", { mode: 0o600 });
  const counterFile = join(root, "op-calls");
  const failFlag = join(root, "op-fail");
  writeFileSync(
    join(root, "op"),
    `#!/bin/bash
printf 'x' >> "${counterFile}"
if [[ -e "${failFlag}" ]]; then
  echo "[ERROR] Too many requests. Your client has been rate-limited." >&2
  exit 1
fi
[[ $OP_SERVICE_ACCOUNT_TOKEN == fixture ]] || exit 1
export DEMO='literal $(false)'
shift 4
exec "$@"
`,
    { mode: 0o700 },
  );
  const runWith = (extraEnv: Record<string, string> = {}) =>
    spawnSync(
      resolve(".local/bin/with-secrets"),
      [
        "demo",
        "--",
        "bash",
        "-c",
        '[[ $DEMO == "literal \\$(false)" && -z ${OP_SERVICE_ACCOUNT_TOKEN+set} ]] && echo started',
      ],
      {
        encoding: "utf8",
        env: { HOME: root, XDG_CONFIG_HOME: root, PATH: root + ":/usr/bin:/bin", ...extraEnv },
      },
    );

  // First run populates cache (1 op call); second run hits cache (still 1 op call).
  assert.equal(runWith().stdout, "started\n");
  assert.equal(runWith().stdout, "started\n");
  assert.equal(statSync(counterFile).size, 1);

  const cacheDir = join(root, ".cache", "with-secrets");
  const cacheFile = join(cacheDir, "demo.env");
  assert.equal(statSync(cacheDir).mode & 0o777, 0o700);
  assert.equal(statSync(cacheFile).mode & 0o777, 0o600);

  // Simulate op rate limit after TTL expiry: stale cache should still succeed.
  writeFileSync(failFlag, "1");
  const past = new Date(Date.now() - 10_000);
  utimesSync(cacheFile, past, past);
  const stale = runWith({ WITH_SECRETS_CACHE_TTL: "1" });
  assert.equal(stale.status, 0);
  assert.equal(stale.stdout, "started\n");
  assert.equal(statSync(counterFile).size, 2);

  // For 15 minutes after a failure, use the stale cache without calling op again.
  const expired = () => runWith({ WITH_SECRETS_CACHE_TTL: "1" });
  const age = (file: string, seconds: number) => {
    const time = new Date(Date.now() - seconds * 1000);
    utimesSync(file, time, time);
  };
  const marker = join(cacheDir, ".demo.failed");
  age(refsFile, 3600);
  assert.equal(expired().stdout, "started\n");
  assert.equal(statSync(counterFile).size, 2);

  // After that it retries, and another failure restarts the wait.
  age(marker, 901);
  assert.equal(expired().stdout, "started\n");
  assert.equal(expired().stdout, "started\n");
  assert.equal(statSync(counterFile).size, 3);

  // Editing the references retries at once.
  age(marker, 60);
  age(refsFile, 30);
  assert.equal(expired().stdout, "started\n");
  assert.equal(statSync(counterFile).size, 4);

  // Without saved values there is nothing to fall back to, so every run tries op.
  rmSync(cacheFile);
  assert.notEqual(expired().status, 0);
  assert.notEqual(expired().status, 0);
  assert.equal(statSync(counterFile).size, 6);

  // A successful refresh ends the wait.
  rmSync(failFlag);
  assert.equal(runWith().stdout, "started\n");
  assert.equal(existsSync(marker), false);
});

test("local-keys keeps private settings out of shared JSON and restores them from private files", (t) => {
  const cwd = sandbox(t);
  const env = { HOME: cwd, PATH: "/usr/bin:/bin" };
  execFileSync("git", ["init", "-q"], { cwd, env });
  const filter = (action: string, path: string, input: string) =>
    execFileSync(resolve(".local/bin/config/local-keys.sh"), [action, path], {
      cwd,
      env,
      input,
      encoding: "utf8",
    });
  for (const [path, shared, local] of [
    [".claude/settings.json", { permissions: {} }, { autoMode: true }],
    [
      ".pi/agent/settings.json",
      { skills: [], packages: [], defaultModel: "gpt-6.2-astra", defaultThinkingLevel: "medium" },
      { defaultProvider: "openai", deviceId: "fixture" },
    ],
  ] as const) {
    const settings = { ...shared, ...local };
    const clean = filter("clean", path, JSON.stringify(settings));
    assert.deepEqual(JSON.parse(clean), shared);
    assert.deepEqual(JSON.parse(filter("smudge", path, clean)), settings);
  }
  const dir = join(cwd, ".git/local-keys");
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  for (const file of readdirSync(dir)) assert.equal(statSync(join(dir, file)).mode & 0o777, 0o600);
});

test("1pass MCP does no startup lookups and never returns profile data or accepts commands", (t) => {
  const root = sandbox(t);
  const bin = join(root, ".local/bin");
  mkdirSync(bin, { recursive: true });
  const calls = join(root, "calls");
  writeFileSync(
    join(bin, "with-secrets"),
    `#!/bin/sh
echo sensitive
echo sensitive >&2
echo x >> "$HOME/calls"
test "$*" = "demo -- /usr/bin/true"
`,
    { mode: 0o700 },
  );
  const call = (args: object) => ({
    method: "tools/call",
    params: { name: "prepare_environment", arguments: args },
  });
  const messages = [
    { method: "initialize" },
    { method: "tools/list" },
    call({ profile: "../demo" }),
    call({ profile: "demo", command: "echo" }),
    call({ profile: "demo" }),
  ];
  const result = spawnSync(process.execPath, [resolve(".local/bin/1pass-mcp.ts")], {
    encoding: "utf8",
    env: { HOME: root, PATH: "/usr/bin:/bin" },
    input:
      messages.map((msg, id) => JSON.stringify({ jsonrpc: "2.0", id, ...msg })).join("\n") + "\n",
  });
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stdout + result.stderr, /sensitive/);
  const replies = result.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line).result);
  assert.equal(replies[1].tools[0].name, "prepare_environment");
  assert.deepEqual(
    replies.slice(2).map((r) => r.isError),
    [true, true, false],
  );
  assert.equal(statSync(calls).size, 2);
});
