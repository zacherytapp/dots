import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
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
        '[[ $DEMO == "literal \\$(false)" && ! -v OP_SERVICE_ACCOUNT_TOKEN ]] && echo started',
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
    [".pi/agent/settings.json", { skills: [], packages: [] }, { model: "fixture" }],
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
