import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  type Result,
  type Run,
  ENV_LOGINS,
  ExitError,
  issueRefs,
  main,
  parseRemoteUrl,
} from "./pr.ts";

/** A fake runner: the first rule whose key prefixes `cmd args` answers; every call is recorded. */
function fake(rules: [string, Partial<Result> | ((input?: string) => Partial<Result>)][]) {
  const calls: { line: string; input?: string }[] = [];
  const run: Run = (cmd, args, opts = {}) => {
    const line = [cmd, ...args].join(" ");
    calls.push({ line, input: opts.input });
    const rule = rules.find(([key]) => line.startsWith(key));
    if (!rule) return { code: 1, stdout: "", stderr: `unexpected: ${line}` };
    const r = typeof rule[1] === "function" ? rule[1](opts.input) : rule[1];
    return { code: 0, stdout: "", stderr: "", ...r };
  };
  return { run, calls };
}
const out = (value: unknown, code = 0): Partial<Result> => ({
  stdout: JSON.stringify(value),
  code,
});

const FORGEJO_REMOTES = {
  stdout: [
    "origin\tssh://git@forgejo.example.com/me/app.git (fetch)",
    "origin\tssh://git@forgejo.example.com/me/app.git (push)",
    "fork\thttps://forgejo.example.com/bob/app.git (fetch)",
  ].join("\n"),
};
const GH_LOGGED_OUT = { code: 1, stderr: "You are not logged into any GitHub hosts." };
const GT_AUTH = out([
  { host: "https://forgejo.example.com", user: "me", active: true, credential_available: true },
]);

const gtRules = (overrides: Parameters<typeof fake>[0] = []): Parameters<typeof fake>[0] => [
  ...overrides,
  ["git remote -v", FORGEJO_REMOTES],
  ["git branch --show-current", { stdout: "feature\n" }],
  ["gh auth status", GH_LOGGED_OUT],
  ["gt auth status", GT_AUTH],
  [
    "gt pr view",
    out({
      number: 7,
      title: "Add login",
      url: "https://forgejo.example.com/me/app/pulls/7",
      state: "open",
      draft: false,
      mergeable: true,
      review_decision: "",
      base: "main",
      head: "feature",
      head_repo: "bob/app",
      head_sha: "abc123",
      body: [
        "Closes #3",
        "Related to #4 and other/lib#9",
        "See https://forgejo.example.com/me/app/issues/5 and https://elsewhere.com/x/y/issues/1",
        "Mentions PR #6 and itself #7; `#99` in code; <!-- #98 -->",
      ].join("\n"),
    }),
  ],
  [
    "gt pr checks 7 --repo https://forgejo.example.com/me/app --required",
    { code: 1, stderr: "Error: the protection of the base branch 'main' requires no checks" },
  ],
  [
    "gt pr checks 7",
    out([
      { name: "ci / lint", state: "success" },
      { name: "ci / test", state: "failure" },
      { name: "ci / e2e", state: "pending" },
    ]),
  ],
  [
    "gt pr review comments 7",
    out([
      {
        id: 31,
        path: "a.ts",
        line: 3,
        resolver: "",
        author: "rev",
        url: "u1",
        body: "Rename this",
      },
      { id: 32, path: "a.ts", line: 3, resolver: "", author: "me", url: "u2", body: "Done?" },
      { id: 33, path: "b.ts", line: 8, resolver: "", author: "rev", url: "u3", body: "Typo" },
      { id: 34, path: "b.ts", line: 8, resolver: "rev", author: "me", url: "u4", body: "Fixed" },
    ]),
  ],
  [
    "gt repo view --repo https://forgejo.example.com/me/app --json default_branch",
    out({ default_branch: "main" }),
  ],
  ["gt issue view 6", out({ number: 6, kind: "pull", state: "open", title: "Other PR", url: "x" })],
  [
    "gt issue view 9 --repo https://forgejo.example.com/other/lib",
    out({ number: 9, kind: "issue", state: "closed", title: "Lib bug", url: "l9" }),
  ],
  ["gt issue view 3", out({ number: 3, kind: "issue", state: "open", title: "Login", url: "i3" })],
  ["gt issue view 4", out({ number: 4, kind: "issue", state: "open", title: "Auth", url: "i4" })],
  ["gt issue view 5", out({ number: 5, kind: "issue", state: "open", title: "SSO", url: "i5" })],
];

test("context on Forgejo: picks gt by host, splits remotes, and normalizes the PR", () => {
  const { run, calls } = fake(gtRules());
  const { stdout, code } = main(["context"], run);
  const ctx = JSON.parse(stdout);
  assert.equal(code, 0);
  assert.equal(calls.find((c) => c.line.startsWith("gt pr view"))?.line.split(" ")[3], "feature");
  assert.deepEqual(
    { host: ctx.host, cli: ctx.cli, login: ctx.login, state: ctx.state, mergeable: ctx.mergeable },
    { host: "forgejo.example.com", cli: "gt", login: "me", state: "open", mergeable: true },
  );
  assert.deepEqual(ctx.base, { repo: "me/app", ref: "main", remote: "origin", isDefault: true });
  assert.deepEqual(ctx.head, { repo: "bob/app", ref: "feature", sha: "abc123", remote: "fork" });
  assert.equal(ctx.reviewDecision, null);
  assert.deepEqual(ctx.checks, {
    scope: "all",
    state: "fail",
    failing: ["ci / test"],
    pending: ["ci / e2e"],
  });
  assert.deepEqual(
    ctx.unresolvedThreads.map((t: { id: number; path: string; line: number; body: string }) => [
      t.id,
      t.path,
      t.line,
      t.body,
    ]),
    [[31, "a.ts", 3, "Rename this"]],
  );
  assert.deepEqual(
    ctx.linkedIssues.map((i: { repo: string; number: number; closes: boolean; state: string }) => [
      `${i.repo}#${i.number}`,
      i.closes,
      i.state,
    ]),
    [
      ["me/app#3", true, "open"],
      ["me/app#4", false, "open"],
      ["other/lib#9", false, "closed"],
      ["me/app#5", false, "open"],
    ],
  );
});

const GH_VIEW = {
  number: 12,
  title: "Fix crash",
  url: "https://github.com/acme/app/pull/12",
  state: "OPEN",
  isDraft: true,
  mergeable: "CONFLICTING",
  reviewDecision: "CHANGES_REQUESTED",
  baseRefName: "trunk",
  headRefName: "fix-crash",
  headRefOid: "def456",
  headRepository: { nameWithOwner: "acme/app" },
  body: "Fixes the crash.",
  closingIssuesReferences: [{ number: 11, repository: { name: "app", owner: { login: "acme" } } }],
};
const ghRules = (overrides: [string, Partial<Result>][] = []): Parameters<typeof fake>[0] => [
  ...overrides,
  [
    "git remote -v",
    {
      stdout:
        "upstream\tgit@github.com:acme/app.git (fetch)\norigin\tgit@github.com:me/app.git (fetch)",
    },
  ],
  [
    "gh auth status",
    out({ hosts: { "github.com": [{ state: "success", active: true, login: "me" }] } }),
  ],
  ["gh pr view", out(GH_VIEW)],
  [
    "gh repo view github.com/acme/app --json defaultBranchRef",
    out({ defaultBranchRef: { name: "main" } }),
  ],
  [
    "gh pr checks 12 -R github.com/acme/app --required",
    out([
      { name: "build", state: "SUCCESS", bucket: "pass" },
      { name: "docs", state: "SKIPPED", bucket: "skipping" },
    ]),
  ],
  [
    "gh api graphql",
    out({
      data: {
        repository: {
          pullRequest: {
            reviewThreads: {
              nodes: [
                { id: "T1", isResolved: true, path: "x.go", line: 1, comments: { nodes: [] } },
                {
                  id: "T2",
                  isResolved: false,
                  path: "y.go",
                  line: 20,
                  comments: {
                    nodes: [{ url: "t2", body: "Handle nil", author: { login: "rev" } }],
                  },
                },
              ],
            },
          },
        },
      },
    }),
  ],
  [
    "gh issue view 11",
    out({
      number: 11,
      state: "OPEN",
      title: "Crash",
      url: "https://github.com/acme/app/issues/11",
    }),
  ],
];

test("context on GitHub: prefers the upstream remote and reads closing references", () => {
  const { run, calls } = fake(ghRules());
  const ctx = JSON.parse(main(["context", "12"], run).stdout);
  assert.ok(
    calls.some(
      (c) => c.line === `gh pr view 12 -R github.com/acme/app --json ${c.line.split("--json ")[1]}`,
    ),
  );
  assert.deepEqual(
    [ctx.cli, ctx.state, ctx.draft, ctx.mergeable, ctx.reviewDecision],
    ["gh", "open", true, false, "changes_requested"],
  );
  assert.deepEqual(ctx.base, {
    repo: "acme/app",
    ref: "trunk",
    remote: "upstream",
    isDefault: false,
  });
  assert.deepEqual(ctx.checks, { scope: "required", state: "pass", failing: [], pending: [] });
  assert.deepEqual(ctx.unresolvedThreads, [
    { id: "T2", path: "y.go", line: 20, author: "rev", url: "t2", body: "Handle nil" },
  ]);
  assert.deepEqual(ctx.linkedIssues, [
    {
      repo: "acme/app",
      number: 11,
      closes: true,
      state: "open",
      title: "Crash",
      url: "https://github.com/acme/app/issues/11",
    },
  ]);
});

test("a PR URL selects host and repo without consulting remotes", () => {
  const { run, calls } = fake(ghRules([["git remote -v", { stdout: "" }]]));
  main(["context", "https://github.com/acme/app/pull/12"], run);
  assert.ok(calls.some((c) => c.line.startsWith("gh pr view 12 -R github.com/acme/app")));
});

test("a host with no gh or gt login fails with the auth exit code", () => {
  const { run } = fake(gtRules([["gt auth status", out([])]]));
  assert.throws(
    () => main(["context"], run),
    (e: ExitError) => e.code === 4 && /MCP/.test(e.message),
  );
});

test("checks exits 8 while pending, 1 on failure, and 6 when the head moved", () => {
  const pending: [string, Partial<Result>] = [
    "gh pr checks",
    out([{ name: "build", state: "PENDING", bucket: "pending" }], 8),
  ];
  const r = main(["checks", "12"], fake(ghRules([pending])).run);
  assert.deepEqual([r.code, JSON.parse(r.stdout).pending], [8, ["build"]]);

  assert.equal(main(["checks"], fake(gtRules()).run).code, 1);

  assert.throws(
    () => main(["checks", "12", "--sha", "0000000"], fake(ghRules()).run),
    (e: ExitError) => e.code === 6,
  );
});

test("checks --wait watches pending required checks, then reports the final state", () => {
  let watched = false;
  const { run, calls } = fake([
    ["gh pr checks 12 -R github.com/acme/app --required --watch", () => ((watched = true), {})],
    [
      "gh pr checks",
      () =>
        out(
          [
            {
              name: "build",
              ...(watched
                ? { state: "SUCCESS", bucket: "pass" }
                : { state: "PENDING", bucket: "pending" }),
            },
          ],
          watched ? 0 : 8,
        ),
    ],
    ...ghRules(),
  ]);
  const r = main(["checks", "12", "--wait", "--sha", "def4"], run);
  assert.deepEqual([r.code, JSON.parse(r.stdout).state], [0, "pass"]);
  assert.ok(calls.some((c) => c.line.endsWith("--required --watch --fail-fast")));
});

test("comment updates the caller's marked comment on GitHub", () => {
  const { run, calls } = fake([
    [
      "gh api --hostname github.com --paginate --slurp repos/acme/app/issues/12/comments",
      out([
        [
          {
            id: 1,
            body: "<!-- review-code:review -->\nold",
            html_url: "c1",
            user: { login: "someone" },
          },
          {
            id: 2,
            body: "<!-- review-code:review -->\nold",
            html_url: "c2",
            user: { login: "me" },
          },
        ],
      ]),
    ],
    [
      "gh api --hostname github.com -X PATCH repos/acme/app/issues/comments/2",
      out({ html_url: "c2" }),
    ],
    ...ghRules(),
  ]);
  const { stdout } = withBody("new findings", (file) =>
    main(["comment", "12", "--marker", "review-code:review", "--body-file", file], run),
  );
  assert.equal(stdout, "c2");
  const patch = calls.find((c) => c.line.includes("PATCH"));
  assert.deepEqual(JSON.parse(patch?.input ?? ""), {
    body: "<!-- review-code:review -->\n\nnew findings",
  });
});

test("comment creates an issue comment on Forgejo when none carries the marker", () => {
  const { run, calls } = fake(
    gtRules([
      ["gt issue comment list 3", out([{ id: 5, body: "unrelated", url: "c5", author: "me" }])],
      [
        "gt issue comment create 3",
        out({ url: "https://forgejo.example.com/me/app/issues/3#issuecomment-9" }),
      ],
    ]),
  );
  const { stdout } = withBody("<!-- sf-quality-gate:report -->\nreport", (file) =>
    main(
      ["comment", "--issue", "3", "--marker", "sf-quality-gate:report", "--body-file", file],
      run,
    ),
  );
  assert.equal(stdout, "https://forgejo.example.com/me/app/issues/3#issuecomment-9");
  const create = calls.find((c) => c.line.startsWith("gt issue comment create"));
  assert.equal(create?.input, "<!-- sf-quality-gate:report -->\nreport");
  assert.ok(!calls.some((c) => c.line.startsWith("gt pr view")));
});

test("base resolves the remote's repository and default branch before any PR exists", () => {
  const gtOut = JSON.parse(main(["base"], fake(gtRules()).run).stdout);
  assert.deepEqual(gtOut, {
    host: "forgejo.example.com",
    cli: "gt",
    repo: "me/app",
    remote: "origin",
    defaultBranch: "main",
  });
  const ghOut = JSON.parse(
    main(
      ["base", "--remote", "origin"],
      fake(
        ghRules([
          [
            "gh repo view github.com/me/app --json defaultBranchRef",
            out({ defaultBranchRef: { name: "main" } }),
          ],
        ]),
      ).run,
    ).stdout,
  );
  assert.deepEqual(ghOut, {
    host: "github.com",
    cli: "gh",
    repo: "me/app",
    remote: "origin",
    defaultBranch: "main",
  });
});

test("resolve takes thread ids positionally and the PR from --pr or the current branch", () => {
  const gtc = fake(gtRules([["gt pr review resolve", {}]]));
  const r = JSON.parse(main(["resolve", "31", "33", "--pr", "7"], gtc.run).stdout);
  assert.deepEqual(r, { number: 7, resolved: ["31", "33"] });
  assert.ok(
    gtc.calls.some(
      (c) => c.line === "gt pr review resolve 7 31 --repo https://forgejo.example.com/me/app",
    ),
  );
  assert.ok(gtc.calls.some((c) => c.line.startsWith("gt pr review resolve 7 33 ")));

  const ghc = fake(ghRules([["gh api graphql", out({ data: {} })]]));
  const g = JSON.parse(main(["resolve", "T2", "--pr", "12"], ghc.run).stdout);
  assert.deepEqual(g, { number: 12, resolved: ["T2"] });
  const call = ghc.calls.find((c) => c.line.includes("resolveReviewThread"));
  assert.match(call?.line ?? "", /--hostname github\.com/);
  assert.match(call?.line ?? "", /-f id=T2/);

  assert.throws(
    () => main(["resolve", "--pr", "7"], fake(gtRules()).run),
    (e: ExitError) => e.code === 2,
  );
  const failing = fake(gtRules([["gt pr review resolve 7 31", { code: 1, stderr: "nope" }]]));
  assert.throws(
    () => main(["resolve", "31", "--pr", "7"], failing.run),
    (e: ExitError) => e.code === 1 && /nope/.test(e.message),
  );
});

test("reviews writes each review with text in full and skips empty ones", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-reviews-"));
  const long = "x".repeat(500);
  const gtc = fake(
    gtRules([
      [
        "gt pr review comments 7",
        out([
          { id: 31, review_id: 5, path: "a.ts", line: 3, resolver: "", author: "rev", body: long },
          { id: 32, review_id: 5, path: "b.ts", line: 0, old_line: 8, resolver: "me", body: "Old" },
        ]),
      ],
      [
        "gt pr review list 7",
        out([
          { id: 5, author: "rev", state: "REQUEST_CHANGES", commit: "abc", url: "u5", body: "Top" },
          { id: 6, author: "rev", state: "REQUEST_REVIEW", commit: "", url: null, body: "" },
        ]),
      ],
    ]),
  );
  const listed = JSON.parse(main(["reviews", "7", "--out", dir], gtc.run).stdout);
  assert.deepEqual(listed, [
    {
      id: 5,
      author: "rev",
      state: "request_changes",
      submittedAt: null,
      commit: "abc",
      url: "u5",
      comments: 2,
      file: path.join(dir, "review-5.md"),
    },
  ]);
  const text = fs.readFileSync(listed[0].file, "utf8");
  assert.match(text, /^# Review 5: request_changes by rev\n\nat abc, u5\n\nTop\n/);
  assert.ok(text.includes(`### a.ts:3 (comment 31)\n\n${long}\n`));
  assert.ok(text.includes("### b.ts:8 (comment 32, resolved)\n\nOld\n"));
  assert.deepEqual(fs.readdirSync(dir), ["review-5.md"]);

  const ghDir = path.join(dir, "gh");
  const ghc = fake(
    ghRules([
      [
        "gh api --hostname github.com --paginate --slurp repos/acme/app/pulls/12/comments",
        out([[{ id: 9, pull_request_review_id: 4, path: "c.ts", line: null, original_line: 2 }]]),
      ],
      [
        "gh api --hostname github.com --paginate --slurp repos/acme/app/pulls/12/reviews",
        out([[{ id: 4, user: { login: "bob" }, state: "COMMENTED", commit_id: "def", body: "" }]]),
      ],
    ]),
  );
  const gh = JSON.parse(main(["reviews", "12", "--out", ghDir], ghc.run).stdout);
  assert.deepEqual(
    gh.map((r: { id: number; comments: number }) => [r.id, r.comments]),
    [[4, 1]],
  );
  assert.match(fs.readFileSync(gh[0].file, "utf8"), /### c\.ts:2 \(comment 9\)/);
});

test("resolve explains a host whose API cannot resolve conversations", () => {
  const stderr =
    "Error: Gitea API returned HTTP 405 for POST /api/v1/repos/me/app/pulls/comments/31/resolve";
  assert.throws(
    () =>
      main(
        ["resolve", "31", "--pr", "7"],
        fake(gtRules([["gt pr review resolve", { code: 1, stderr }]])).run,
      ),
    (e: ExitError) => /resolve them in the web UI/.test(e.message),
  );
});

/** A gt PR view that turns merged once `gt pr merge` ran. */
function mergeRules(opts: { mergeCode?: number; deleteCode?: number } = {}) {
  let merged = false;
  const view = {
    number: 7,
    title: "Add login",
    url: "https://forgejo.example.com/me/app/pulls/7",
    draft: false,
    mergeable: true,
    review_decision: "",
    base: "main",
    head: "feature",
    head_repo: "bob/app",
    head_sha: "abc123",
    body: "",
  };
  return gtRules([
    ["gt pr merge", () => ((merged = !opts.mergeCode), { code: opts.mergeCode ?? 0 })],
    [
      "gt api -X DELETE",
      { code: opts.deleteCode ?? 0, stderr: opts.deleteCode ? "403 protected branch" : "" },
    ],
    [
      "gt pr view",
      () =>
        out({
          ...view,
          state: merged ? "merged" : "open",
          merge_commit_sha: merged ? "9999999" : null,
        }),
    ],
  ]);
}

test("merge refuses a moved head with exit 6 before merging", () => {
  const { run, calls } = fake(mergeRules());
  assert.throws(
    () => main(["merge", "7", "--method", "squash", "--sha", "0000000"], run),
    (e: ExitError) => e.code === 6,
  );
  assert.ok(!calls.some((c) => c.line.startsWith("gt pr merge")));
});

test("merge needs --sha and a known --method", () => {
  for (const args of [
    ["merge", "7", "--method", "squash"],
    ["merge", "7", "--sha", "abc123"],
    ["merge", "7", "--sha", "abc123", "--method", "yolo"],
  ]) {
    assert.throws(
      () => main(args, fake(mergeRules()).run),
      (e: ExitError) => e.code === 2,
    );
  }
});

test("merge on Forgejo guards the head, reads back the merge commit and deletes the head branch", () => {
  const { run, calls } = fake(mergeRules());
  const r = JSON.parse(
    main(["merge", "7", "--method", "squash", "--sha", "abc", "--delete-branch"], run).stdout,
  );
  assert.deepEqual(r, {
    number: 7,
    url: "https://forgejo.example.com/me/app/pulls/7",
    state: "merged",
    method: "squash",
    mergeCommit: "9999999",
    branchDeleted: true,
  });
  const merge = calls.find((c) => c.line.startsWith("gt pr merge"));
  assert.equal(
    merge?.line,
    "gt pr merge 7 --repo https://forgejo.example.com/me/app --method squash --match-head-commit abc123 --yes",
  );
  const del = calls.find((c) => c.line.startsWith("gt api -X DELETE"));
  assert.equal(
    del?.line,
    "gt api -X DELETE --host https://forgejo.example.com repos/bob/app/branches/feature",
  );
});

test("a failed branch delete is reported without failing the merge", () => {
  const { run } = fake(mergeRules({ deleteCode: 1 }));
  const r = JSON.parse(
    main(["merge", "7", "--method", "merge", "--sha", "abc123", "--delete-branch"], run).stdout,
  );
  assert.deepEqual([r.state, r.branchDeleted, r.reason], ["merged", false, "403 protected branch"]);
});

test("merge maps the CLI's exit 6 to a head mismatch and other failures to 1", () => {
  const args = ["merge", "7", "--method", "rebase", "--sha", "abc123"];
  assert.throws(
    () => main(args, fake(mergeRules({ mergeCode: 6 })).run),
    (e: ExitError) => e.code === 6,
  );
  assert.throws(
    () => main(args, fake(mergeRules({ mergeCode: 1 })).run),
    (e: ExitError) => e.code === 1,
  );
});

test("merge on GitHub passes the method and head guard and deletes through the head repo", () => {
  let merged = false;
  const { run, calls } = fake([
    ["gh pr merge", () => ((merged = true), {})],
    ["gh api --hostname github.com -X DELETE", {}],
    [
      "gh pr view",
      () =>
        out({
          ...GH_VIEW,
          isDraft: false,
          headRepository: { nameWithOwner: "me/app" },
          state: merged ? "MERGED" : "OPEN",
          mergeCommit: merged ? { oid: "5555555" } : null,
        }),
    ],
    ...ghRules(),
  ]);
  const r = JSON.parse(
    main(["merge", "12", "--method", "squash", "--sha", "def456", "--delete-branch"], run).stdout,
  );
  assert.deepEqual([r.state, r.mergeCommit, r.branchDeleted], ["merged", "5555555", true]);
  assert.ok(
    calls.some(
      (c) => c.line === "gh pr merge 12 -R github.com/acme/app --squash --match-head-commit def456",
    ),
  );
  assert.ok(
    calls.some(
      (c) =>
        c.line === "gh api --hostname github.com -X DELETE repos/me/app/git/refs/heads/fix-crash",
    ),
  );
});

test("ready marks a draft PR ready, and leaves a ready one alone", () => {
  const gh = fake([["gh pr ready", {}], ...ghRules()]);
  const r = JSON.parse(main(["ready", "12"], gh.run).stdout);
  assert.deepEqual(r, { number: 12, url: "https://github.com/acme/app/pull/12", draft: false });
  assert.ok(gh.calls.some((c) => c.line === "gh pr ready 12 -R github.com/acme/app"));

  const gt = fake(gtRules([["gt pr ready", {}]]));
  main(["ready", "7"], gt.run);
  assert.ok(!gt.calls.some((c) => c.line.startsWith("gt pr ready")));
});

test("ready on Forgejo runs gt pr ready for a draft", () => {
  const draft = out({
    number: 7,
    title: "t",
    url: "u7",
    state: "open",
    draft: true,
    base: "main",
    head: "feature",
    head_repo: "bob/app",
    head_sha: "abc123",
    body: "",
  });
  const gt = fake(
    gtRules([
      ["gt pr view", draft],
      ["gt pr ready", {}],
    ]),
  );
  main(["ready", "7"], gt.run);
  assert.ok(
    gt.calls.some((c) => c.line === "gt pr ready 7 --repo https://forgejo.example.com/me/app"),
  );
});

test("create opens the PR in the base repository and prints its URL", () => {
  const gh = fake([
    ["gh pr create", { stdout: "Creating...\nhttps://github.com/acme/app/pull/40\n" }],
    ...ghRules(),
  ]);
  const url = withBody("body", (file) =>
    main(
      [
        "create",
        "--base",
        "trunk",
        "--head",
        "me:topic",
        "--title",
        "T",
        "--body-file",
        file,
        "--draft",
      ],
      gh.run,
    ),
  ).stdout;
  assert.equal(url, "https://github.com/acme/app/pull/40");
  const call = gh.calls.find((c) => c.line.startsWith("gh pr create"))?.line ?? "";
  assert.match(
    call,
    /^gh pr create --repo github\.com\/acme\/app --base trunk --head me:topic --title T --body-file .+ --draft$/,
  );

  const gt = fake(
    gtRules([["gt pr create", out({ url: "https://forgejo.example.com/me/app/pulls/8" })]]),
  );
  const u = withBody("body", (file) =>
    main(
      [
        "create",
        "--remote",
        "origin",
        "--base",
        "main",
        "--head",
        "topic",
        "--title",
        "T",
        "--body-file",
        file,
      ],
      gt.run,
    ),
  ).stdout;
  assert.equal(u, "https://forgejo.example.com/me/app/pulls/8");
  const g = gt.calls.find((c) => c.line.startsWith("gt pr create"))?.line ?? "";
  assert.match(
    g,
    /^gt pr create --remote origin --base main --head topic --title T --body-file .+ --yes --json url$/,
  );

  assert.throws(
    () => main(["create", "--base", "main", "--title", "T"], gt.run),
    (e: ExitError) => e.code === 2,
  );
});

test("checks --wait guards with the local HEAD only when the PR is the current checkout", () => {
  const local = (branch: string, head: string): [string, Partial<Result>][] => [
    ["git branch --show-current", { stdout: `${branch}\n` }],
    ["git rev-parse HEAD", { stdout: `${head}\n` }],
  ];
  assert.throws(
    () => main(["checks", "12", "--wait"], fake(ghRules(local("fix-crash", "0000000"))).run),
    (e: ExitError) => e.code === 6,
  );
  const same = main(["checks", "12", "--wait"], fake(ghRules(local("fix-crash", "def456"))).run);
  assert.equal(same.code, 0);
  const other = main(["checks", "12", "--wait"], fake(ghRules(local("elsewhere", "0000000"))).run);
  assert.equal(other.code, 0);
  // no --wait: never consults git for a default
  const { run, calls } = fake(ghRules(local("fix-crash", "0000000")));
  main(["checks", "12"], run);
  assert.ok(!calls.some((c) => c.line.startsWith("git rev-parse")));
});

const AGENT = ENV_LOGINS.reviewer;
const ENV_ACTIVE = out([{ host: "https://forgejo.example.com", active: true }]);
/** gtRules answered through a `gt` wrapper instead of `gt` itself. */
const via = (bin: string) =>
  gtRules().map(([key, r]): Parameters<typeof fake>[0][number] => [
    key.replace(/^gt /, `${bin} `),
    r,
  ]);

test("review posts the agent's review with inline comments when it can see the PR", () => {
  const { run, calls } = fake([
    [`${AGENT} auth status`, ENV_ACTIVE],
    [`${AGENT} api user`, { stdout: "agent_reviewer\n" }],
    [`${AGENT} pr review 7`, out({ url: "https://forgejo.example.com/me/app/pulls/7#r1" })],
    ...via(AGENT).filter(([key]) => key.startsWith(`${AGENT} pr view`)),
    ...gtRules(),
  ]);
  const { stdout } = withBody("findings", (file) =>
    main(
      [
        "review",
        "--marker",
        "review-code:review",
        "--body-file",
        file,
        "--comments-file",
        "inline.json",
        "--request-changes",
      ],
      run,
    ),
  );
  assert.deepEqual(JSON.parse(stdout), {
    as: "reviewer",
    login: "agent_reviewer",
    url: "https://forgejo.example.com/me/app/pulls/7#r1",
  });
  const posted = calls.find((c) => c.line.startsWith(`${AGENT} pr review 7`));
  assert.match(posted?.line ?? "", /--request-changes --body-file - --comments-file inline\.json/);
  assert.equal(posted?.input, "<!-- review-code:review -->\n\nfindings");
});

test("review falls back to your marker comment when the agent cannot see the PR", () => {
  const { run, calls } = fake([
    [`${AGENT} auth status`, ENV_ACTIVE],
    [`${AGENT} api user`, { stdout: "agent_reviewer\n" }],
    [`${AGENT} pr view`, { code: 1, stderr: "Error: 404 Not Found" }],
    ["gt issue comment list 7", out([])],
    ["gt issue comment create 7", out({ url: "c7" })],
    ...gtRules(),
  ]);
  const { stdout } = withBody("findings", (file) =>
    main(["review", "--marker", "review-code:review", "--body-file", file], run),
  );
  const result = JSON.parse(stdout);
  assert.deepEqual([result.as, result.login, result.url], ["user", "me", "c7"]);
  assert.match(result.reason, /agent_reviewer cannot see me\/app/);
  assert.ok(!calls.some((c) => c.line.startsWith(`${AGENT} pr review`)));
});

test("a gt login the keyring cannot give falls back to the tea env login", () => {
  const TEA = ENV_LOGINS.user;
  const { run, calls } = fake([
    ["gt auth status", out([])],
    [`${TEA} auth status`, ENV_ACTIVE],
    [`${TEA} api user`, { stdout: "me\n" }],
    ...via(TEA),
    ...gtRules(),
  ]);
  const ctx = JSON.parse(main(["context"], run).stdout);
  assert.deepEqual([ctx.cli, ctx.login, ctx.number], ["gt", "me", 7]);
  assert.ok(calls.some((c) => c.line.startsWith(`${TEA} pr view feature`)));
});

test("parses scp, ssh and https remotes", () => {
  assert.deepEqual(parseRemoteUrl("git@github.com:acme/app.git"), {
    host: "github.com",
    repo: "acme/app",
  });
  assert.deepEqual(parseRemoteUrl("ssh://git@forgejo.example.com:2222/me/app.git"), {
    host: "forgejo.example.com",
    repo: "me/app",
  });
  assert.deepEqual(parseRemoteUrl("https://forgejo.example.com/me/app"), {
    host: "forgejo.example.com",
    repo: "me/app",
  });
  assert.equal(parseRemoteUrl("/srv/git/app.git"), null);
});

test("issueRefs ignores refs inside words and paths", () => {
  assert.deepEqual(issueRefs("C#1 and a/b/c#2 and x#3", "h", "me/app"), []);
  assert.deepEqual(
    issueRefs("Fixes: #2, resolves #3", "h", "me/app").map((r) => [r.number, r.closes]),
    [
      [2, true],
      [3, true],
    ],
  );
});

function withBody<T>(body: string, fn: (file: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-test-"));
  try {
    const file = path.join(dir, "body.md");
    fs.writeFileSync(file, body);
    return fn(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
