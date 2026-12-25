import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FORGEJO, GITHUB, fake, json } from "./fake-host.test.ts";
import { ExitError, parseRemoteUrl, resolveRepo } from "./host.ts";
import { main } from "./review.ts";

test("parseRemoteUrl reads scp-like, SSH and HTTPS remotes", () => {
  assert.deepEqual(parseRemoteUrl("git@github.com:me/app.git"), {
    host: "github.com",
    owner: "me",
    name: "app",
  });
  assert.deepEqual(parseRemoteUrl("ssh://git@code.example.com:2222/team/app.git"), {
    host: "code.example.com",
    owner: "team",
    name: "app",
  });
  assert.deepEqual(parseRemoteUrl("https://code.example.com/team/app/"), {
    host: "code.example.com",
    owner: "team",
    name: "app",
  });
});

test("resolveRepo prefers upstream and selects the configured Forgejo instance", () => {
  const { exec } = fake(FORGEJO);
  assert.equal(resolveRepo(undefined, exec).kind, "forgejo");
});

test("resolveRepo exits 4 when neither CLI is logged in", () => {
  const { exec } = fake([
    ["git remote get-url origin", { stdout: "git@github.com:me/app.git" }],
    ["git remote", { stdout: "origin\n" }],
    ["gh auth status", { code: 1 }],
  ]);
  assert.throws(
    () => resolveRepo(undefined, exec),
    (e: ExitError) => e.code === 4,
  );
});

test("last returns your newest submitted review's commit when HEAD contains it", () => {
  const { exec } = fake([
    ...GITHUB,
    ["gh pr view feature", json({ number: 7, author: { login: "bob" }, headRefOid: "c3" })],
    ["gh api --hostname github.com user", json({ login: "me" })],
    [
      "gh api --hostname github.com repos/me/app/pulls/7/reviews",
      json([
        [
          { user: { login: "me" }, state: "CHANGES_REQUESTED", commit_id: "c1" },
          { user: { login: "me" }, state: "COMMENTED", commit_id: "c2" },
          { user: { login: "bob" }, state: "COMMENTED", commit_id: "c3" },
          { user: { login: "me" }, state: "PENDING", commit_id: "c3" },
        ],
      ]),
    ],
    ["git merge-base --is-ancestor c2 HEAD", {}],
  ]);
  assert.equal(main(["last"], exec), "c2");
});

test("last is empty when the reviewed commit left the branch's history", () => {
  const { exec } = fake([
    ...FORGEJO,
    ["tea pr view feature", json({ number: 3, author: "bob", head_sha: "c9" })],
    [
      "gt-reviewer pr review list 3",
      json([{ author: "agent_reviewer", state: "APPROVED", commit: "c1", dismissed: false }]),
    ],
    ["git merge-base --is-ancestor c1 HEAD", { code: 1 }],
  ]);
  assert.equal(main(["last"], exec), "");
});

function files(comments: unknown[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-test-"));
  const body = path.join(dir, "body.md");
  const commentsFile = path.join(dir, "comments.json");
  fs.writeFileSync(body, "## Code review\n");
  fs.writeFileSync(commentsFile, JSON.stringify(comments));
  return { body, commentsFile };
}

test("post sends a GitHub review pinned to the head with right-side inline comments", () => {
  const { body, commentsFile } = files([{ path: "a.ts", line: 4, body: "**blocker** x" }]);
  const { exec, calls } = fake([
    ...GITHUB,
    ["gh pr view 7", json({ number: 7, author: { login: "bob" }, headRefOid: "c3" })],
    ["git rev-parse HEAD", { stdout: "c3\n" }],
    ["gh api --hostname github.com user", json({ login: "me" })],
    ["gh api --hostname github.com -X POST", json({ html_url: "https://github.com/r/1" })],
  ]);
  const args = ["post", "7", "--event", "request-changes", "--body-file", body];
  assert.equal(main([...args, "--comments-file", commentsFile], exec), "https://github.com/r/1");
  const sent = JSON.parse(calls.at(-1)!.input!);
  assert.equal(sent.event, "REQUEST_CHANGES");
  assert.equal(sent.commit_id, "c3");
  assert.deepEqual(sent.comments, [
    { path: "a.ts", line: 4, body: "**blocker** x", side: "RIGHT" },
  ]);
});

test("post refuses when the PR head moved past the reviewed HEAD", () => {
  const { body } = files([]);
  const { exec } = fake([
    ...GITHUB,
    ["gh pr view 7", json({ number: 7, author: { login: "bob" }, headRefOid: "c4" })],
    ["git rev-parse HEAD", { stdout: "c3\n" }],
  ]);
  assert.throws(
    () => main(["post", "7", "--event", "comment", "--body-file", body], exec),
    (e: ExitError) => e.code === 6,
  );
});

test("post on a zakk PR uses agent_reviewer for approval", () => {
  const { body } = files([]);
  const { exec, calls } = fake([
    ...FORGEJO,
    ["tea pr view 3", json({ number: 3, author: "zakk", head_sha: "c9" })],
    ["git rev-parse HEAD", { stdout: "c9\n" }],
    ["gt-reviewer pr review 3", {}],
  ]);
  main(["post", "3", "--event", "approve", "--body-file", body], exec);
  const review = calls.find((c) => c.line.startsWith("gt-reviewer pr review 3"))!.line;
  assert.match(review, /--commit c9 --approve /);
  assert.match(review, /-R forgejo\.abyssus\.me\/team\/app$/);
});

test("unknown Git remotes are never probed with credentials", () => {
  const { exec, calls } = fake([
    ["git remote get-url upstream", { stdout: "git@elsewhere.example.com:team/app.git" }],
    ...FORGEJO,
  ]);
  assert.throws(
    () => resolveRepo(undefined, exec),
    (e: ExitError) => e.code === 4,
  );
  assert.ok(calls.every((c) => c.line.startsWith("git ")));
});

test("review refuses a PR URL pointing outside the selected repository", () => {
  const { exec, calls } = fake(FORGEJO);
  assert.throws(
    () => main(["last", "https://elsewhere.example.com/team/app/pulls/3"], exec),
    /reference/,
  );
  assert.ok(calls.every((c) => !c.line.includes("elsewhere")));
});

test("review refuses the wrong identity even for a comment", () => {
  const { body } = files([]);
  const { exec, calls } = fake([
    ["gt-reviewer api user", json({ login: "zakk" })],
    ...FORGEJO,
    ["tea pr view 3", json({ number: 3, author: "bob", head_sha: "c9" })],
    ["git rev-parse HEAD", { stdout: "c9" }],
  ]);
  assert.throws(
    () => main(["post", "3", "--event", "comment", "--body-file", body], exec),
    /agent_reviewer/,
  );
  assert.equal(
    calls.some((c) => c.line.includes(" pr review ")),
    false,
  );
});

test("review refuses to replace a self-approval with a comment", () => {
  const { body } = files([]);
  const { exec, calls } = fake([
    ...FORGEJO,
    ["tea pr view 3", json({ number: 3, author: "agent_reviewer", head_sha: "c9" })],
    ["git rev-parse HEAD", { stdout: "c9" }],
  ]);
  assert.throws(
    () => main(["post", "3", "--event", "approve", "--body-file", body], exec),
    /author/,
  );
  assert.equal(
    calls.some((c) => c.line.includes(" pr review ")),
    false,
  );
});
