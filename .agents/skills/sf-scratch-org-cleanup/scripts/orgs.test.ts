import assert from "node:assert/strict";
import { test } from "node:test";
import { type Result, type Run, main } from "./orgs.ts";

const NOW = new Date("2026-11-30T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const inDays = (n: number) => daysAgo(-n);

function scratch(over: Record<string, unknown>) {
  return {
    alias: "x",
    username: "x@example.com",
    orgId: "00D000000000001",
    status: "Active",
    createdDate: daysAgo(30),
    expirationDate: inDays(10),
    lastUsed: daysAgo(20),
    isDefaultUsername: false,
    devHubUsername: "hub@example.com",
    isScratch: true,
    accessToken: "secret",
    ...over,
  };
}
const list = (...orgs: unknown[]) => ({
  stdout: JSON.stringify({
    status: 0,
    result: { nonScratchOrgs: [{ alias: "hub" }], scratchOrgs: orgs },
  }),
});

/** First rule whose key prefixes `cmd args` answers; every call is recorded. */
function fake(rules: [string, Partial<Result> | (() => Partial<Result>)][]) {
  const calls: string[] = [];
  const run: Run = (cmd, args) => {
    const line = [cmd, ...args].join(" ");
    calls.push(line);
    const rule = rules.find(([key]) => line.startsWith(key));
    if (!rule) return { code: 1, stdout: "", stderr: `unexpected: ${line}` };
    const r = typeof rule[1] === "function" ? rule[1]() : rule[1];
    return { code: 0, stdout: "", stderr: "", ...r };
  };
  return { run, calls };
}

const gitRules = (merged: Record<string, number>): [string, Partial<Result>][] => [
  ["git remote", { stdout: "origin\nupstream\n" }],
  ["git symbolic-ref refs/remotes/upstream/HEAD", { stdout: "refs/remotes/upstream/trunk\n" }],
  ["git rev-parse --verify --quiet refs/remotes/upstream/trunk", { stdout: "abc\n" }],
  ...Object.entries(merged).flatMap(([branch, code]): [string, Partial<Result>][] => [
    [`git rev-parse --verify --quiet refs/heads/${branch}`, { stdout: `${branch}-tip\n` }],
    [`git rev-parse --verify --quiet refs/remotes/upstream/${branch}`, { code: 1 }],
    [`git merge-base --is-ancestor ${branch}-tip upstream/trunk`, { code }],
  ]),
  ["git rev-parse --verify --quiet", { code: 1 }],
];

const json = (r: { stdout: string }) => JSON.parse(r.stdout) as Record<string, unknown>[];

test("inventory lists only scratch orgs, asks for --all, and never leaks tokens", () => {
  const { run, calls } = fake([["sf org list", list(scratch({}))]]);
  const r = main(["inventory", "--json"], { run, now: NOW });
  assert.equal(r.code, 0);
  assert.ok(calls.includes("sf org list --all --json"));
  const [org] = json(r);
  assert.equal(org.alias, "x");
  assert.equal(org.ageDays, 30);
  assert.equal(org.lastUsedDays, 20);
  assert.equal(org.expired, false);
  assert.ok(!r.stdout.includes("secret"));
});

test("a merged exact alias branch on the real default branch makes an old idle org a candidate", () => {
  const { run, calls } = fake([
    ["sf org list", list(scratch({ alias: "feat-a" }))],
    ...gitRules({ "feat-a": 0 }),
  ]);
  const [org] = json(main(["inventory", "--json"], { run, now: NOW }));
  assert.equal(org.recommendation, "candidate after review");
  assert.equal(org.branch, "merged");
  assert.ok(calls.includes("git merge-base --is-ancestor feat-a-tip upstream/trunk"));
});

test("unmerged, missing or unknown branch evidence keeps the org", () => {
  const orgs = [scratch({ alias: "open" }), scratch({ alias: "none", username: "n@e.com" })];
  const { run } = fake([["sf org list", list(...orgs)], ...gitRules({ open: 1 })]);
  const rows = json(main(["inventory", "--json"], { run, now: NOW }));
  assert.deepEqual(
    rows.map((o) => [o.branch, o.recommendation]),
    [
      ["unmerged", "keep"],
      ["unknown", "keep"],
    ],
  );
  const noRepo = fake([
    ["sf org list", list(scratch({ alias: "feat-a" }))],
    ["git", { code: 128, stderr: "not a git repository" }],
  ]);
  const [org] = json(main(["inventory", "--json"], { run: noRepo.run, now: NOW }));
  assert.equal(org.branch, "unknown");
  assert.equal(org.recommendation, "keep");
});

test("default, recently used, recently created and unknown lastUsed all keep", () => {
  const orgs = [
    scratch({ alias: "d", username: "d@e.com", isDefaultUsername: true }),
    scratch({ alias: "u", username: "u@e.com", lastUsed: daysAgo(2) }),
    scratch({ alias: "c", username: "c@e.com", createdDate: daysAgo(3), lastUsed: undefined }),
    scratch({ alias: "n", username: "n@e.com", lastUsed: undefined }),
  ];
  const { run } = fake([["sf org list", list(...orgs)], ...gitRules({ d: 0, u: 0, c: 0, n: 0 })]);
  const rows = json(main(["inventory", "--json"], { run, now: NOW }));
  assert.deepEqual(
    rows.map((o) => o.recommendation),
    ["keep", "keep", "keep", "keep"],
  );
  assert.equal(rows[3].lastUsedDays, null);
});

test("--recent-days widens the keep window", () => {
  const { run } = fake([
    ["sf org list", list(scratch({ alias: "feat-a" }))],
    ...gitRules({ "feat-a": 0 }),
  ]);
  const [org] = json(main(["inventory", "--json", "--recent-days", "30"], { run, now: NOW }));
  assert.equal(org.recommendation, "keep");
});

test("expired orgs are expired candidates unless they are the default", () => {
  const orgs = [
    scratch({ alias: "e1", username: "1@e.com", status: "Expired" }),
    scratch({ alias: "e2", username: "2@e.com", expirationDate: daysAgo(1) }),
    scratch({ alias: "e3", username: "3@e.com", status: "Expired", isDefaultUsername: true }),
  ];
  const { run } = fake([
    ["sf org list", list(...orgs)],
    ["git", { code: 128 }],
  ]);
  const rows = json(main(["inventory", "--json"], { run, now: NOW }));
  assert.deepEqual(
    rows.map((o) => [o.expired, o.recommendation]),
    [
      [true, "expired candidate"],
      [true, "expired candidate"],
      [true, "keep"],
    ],
  );
});

test("default branch comes from the remote HEAD, preferring upstream, with an explicit --remote", () => {
  const { run, calls } = fake([
    ["sf org list", list(scratch({ alias: "feat-a" }))],
    ["git remote", { stdout: "origin\nupstream\n" }],
    ["git symbolic-ref refs/remotes/origin/HEAD", { stdout: "refs/remotes/origin/develop\n" }],
    ["git rev-parse --verify --quiet refs/remotes/origin/develop", { stdout: "abc\n" }],
    ["git rev-parse --verify --quiet", { code: 1 }],
  ]);
  main(["inventory", "--json", "--remote", "origin"], { run, now: NOW });
  assert.ok(calls.some((c) => c.startsWith("git symbolic-ref refs/remotes/origin/HEAD")));
  assert.ok(!calls.some((c) => c.includes("upstream")));
});

test("falls back to ls-remote --symref when the local remote HEAD is not set", () => {
  const { run, calls } = fake([
    ["sf org list", list(scratch({ alias: "feat-a" }))],
    ["git remote", { stdout: "origin\n" }],
    ["git symbolic-ref", { code: 1 }],
    ["git ls-remote --symref origin HEAD", { stdout: "ref: refs/heads/trunk\tHEAD\nabc\tHEAD\n" }],
    ["git rev-parse --verify --quiet refs/remotes/origin/trunk", { stdout: "abc\n" }],
    ["git rev-parse --verify --quiet refs/heads/feat-a", { stdout: "t\n" }],
    ["git rev-parse --verify --quiet", { code: 1 }],
    ["git merge-base", { code: 0 }],
  ]);
  const [org] = json(main(["inventory", "--json"], { run, now: NOW }));
  assert.equal(org.branch, "merged");
  assert.ok(calls.some((c) => c.startsWith("git ls-remote --symref origin HEAD")));
});

test("the table has the summary line and never says safe", () => {
  const orgs = [
    scratch({ alias: "feat-a", username: "a|b@e.com" }),
    scratch({ alias: "e1", username: "1@e.com", status: "Expired" }),
    scratch({ alias: "k", username: "k@e.com", isDefaultUsername: true }),
  ];
  const { run } = fake([["sf org list", list(...orgs)], ...gitRules({ "feat-a": 0 })]);
  const r = main(["inventory"], { run, now: NOW });
  assert.match(
    r.stdout,
    /\| # \| Alias \/ Username \| Age \| Status \| Last used \| Default \| Recommendation \| Evidence and unknowns \|/,
  );
  assert.match(
    r.stdout,
    /3 scratch orgs — 1 keep, 1 candidates after review, 1 expired candidates\./,
  );
  assert.ok(r.stdout.includes("a\\|b@e.com"));
  assert.ok(!/safe/i.test(r.stdout));
});

test("no scratch orgs is reported plainly", () => {
  const { run } = fake([["sf org list", list()]]);
  const r = main(["inventory"], { run, now: NOW });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /0 scratch orgs/);
});

const delRules = (orgs: unknown[], extra: [string, Partial<Result>][] = []) => [
  ...extra,
  ["sf org list", list(...orgs)] as [string, Partial<Result>],
];
const deletes = (calls: string[]) => calls.filter((c) => c.startsWith("sf org delete"));

test("delete validates every target first and aborts the whole batch on any refusal", () => {
  const orgs = [
    scratch({ alias: "ok", username: "ok@e.com" }),
    scratch({ alias: "def", username: "def@e.com", isDefaultUsername: true }),
  ];
  const { run, calls } = fake(delRules(orgs));
  for (const bad of ["def", "missing", "hub"]) {
    const r = main(["delete", "ok", bad], { run, now: NOW });
    assert.equal(r.code, 2, bad);
    assert.ok(r.stderr.includes(bad));
  }
  assert.deepEqual(deletes(calls), []);
});

test("delete refuses when the orgId no longer matches alias=orgId", () => {
  const { run, calls } = fake(delRules([scratch({ alias: "ok", orgId: "00D000000000009" })]));
  const r = main(["delete", "ok=00D000000000001"], { run, now: NOW });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /identity changed/);
  assert.deepEqual(deletes(calls), []);
});

test("delete removes each target, reports JSON, and counts what remains from a fresh list", () => {
  let lists = 0;
  const orgs = [
    scratch({ alias: "a", username: "a@e.com", orgId: "00D000000000001" }),
    scratch({ alias: "b", username: "b@e.com", orgId: "00D000000000002" }),
    scratch({ alias: "c", username: "c@e.com", orgId: "00D000000000003" }),
  ];
  const { run, calls } = fake([
    ["sf org delete scratch --target-org a", { stdout: '{"status":0,"result":{"orgId":"1"}}' }],
    [
      "sf org delete scratch --target-org b@e.com",
      { stdout: '{"status":0,"result":{"orgId":"2"}}' },
    ],
    ["sf org list", () => list(...(lists++ === 0 ? orgs : [orgs[2]]))],
  ]);
  const r = main(["delete", "a=00D000000000001", "b@e.com"], { run, now: NOW });
  assert.equal(r.code, 0);
  assert.deepEqual(deletes(calls), [
    "sf org delete scratch --target-org a --no-prompt --json",
    "sf org delete scratch --target-org b@e.com --no-prompt --json",
  ]);
  const out = JSON.parse(r.stdout);
  assert.equal(out.remaining, 1);
  assert.equal(out.results.length, 2);
  assert.equal(out.results[0].ok, true);
});

test("a failed deletion is reported and exits 1 but the others still run", () => {
  const orgs = [scratch({ alias: "a" }), scratch({ alias: "b", username: "b@e.com" })];
  const { run, calls } = fake([
    ["sf org delete scratch --target-org a", { code: 1, stdout: '{"status":1,"message":"boom"}' }],
    ["sf org delete scratch --target-org b", { stdout: '{"status":0,"result":{}}' }],
    ["sf org list", list(...orgs)],
  ]);
  const r = main(["delete", "a", "b"], { run, now: NOW });
  assert.equal(r.code, 1);
  assert.equal(deletes(calls).length, 2);
  assert.equal(JSON.parse(r.stdout).results[0].ok, false);
});

test("usage errors exit 2", () => {
  const { run } = fake([]);
  assert.equal(main([], { run, now: NOW }).code, 2);
  assert.equal(main(["delete"], { run, now: NOW }).code, 2);
  assert.equal(main(["inventory", "--recent-days", "x"], { run, now: NOW }).code, 2);
});
