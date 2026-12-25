import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FORGEJO, GITHUB, fake, json } from "../../review-code/scripts/fake-host.test.ts";
import { main } from "./feedback.ts";

const thread = (id: string, resolved: boolean, comment: number, body: string) => ({
  id,
  isResolved: resolved,
  path: "src/a.ts",
  line: null,
  originalLine: 12,
  comments: { nodes: [{ databaseId: comment, author: { login: "bob" }, body }] },
});

test("list shows open GitHub threads and failed checks, even while others are pending", () => {
  const { exec } = fake([
    ...GITHUB,
    ["gh pr view feature", json({ number: 7, author: { login: "me" }, headRefOid: "c3" })],
    [
      "gh api --hostname github.com graphql",
      json({
        data: {
          repository: {
            pullRequest: {
              reviewThreads: {
                nodes: [thread("T1", false, 11, "Rename this\nmore"), thread("T2", true, 12, "ok")],
              },
            },
          },
        },
      }),
    ],
    [
      "gh pr checks 7",
      json(
        [
          { name: "lint", bucket: "fail", link: "https://ci/1" },
          { name: "test", bucket: "pending", link: "https://ci/2" },
        ],
        8,
      ),
    ],
  ]);
  assert.equal(
    main(["list"], exec),
    "thread T1:11 src/a.ts:12 @bob Rename this\ncheck fail lint https://ci/1",
  );
});

test("list groups Forgejo replies into their first comment's thread", () => {
  const { exec } = fake([
    ...FORGEJO,
    ["tea pr view 3", json({ number: 3, author: "me", head_sha: "c9" })],
    [
      "tea pr review comments 3",
      json([
        { id: 21, path: "b.ts", line: 5, old_line: 0, author: "me", body: "reply", resolver: "" },
        { id: 20, path: "b.ts", line: 5, old_line: 0, author: "bob", body: "Why?", resolver: "" },
        { id: 30, path: "c.ts", line: 1, old_line: 0, author: "bob", body: "done", resolver: "me" },
      ]),
    ],
    ["tea pr checks 3", json([{ name: "ci", state: "error", url: "https://ci/3" }], 1)],
  ]);
  assert.equal(
    main(["list", "3"], exec),
    "thread 20 b.ts:5 @bob Why?\ncheck error ci https://ci/3",
  );
});

function bodyFile() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "feedback-test-")), "reply.md");
  fs.writeFileSync(file, "Fixed in c4.");
  return file;
}

test("reply answers the GitHub comment, then resolves its thread", () => {
  const { exec, calls } = fake([
    ...GITHUB,
    ["gh pr view 7", json({ number: 7, author: { login: "me" }, headRefOid: "c3" })],
    ["gh api --hostname github.com -X POST", json({ html_url: "https://github.com/c/1" })],
    ["gh api --hostname github.com graphql -f id=T1", json({})],
  ]);
  assert.equal(
    main(["reply", "T1:11", "7", "--body-file", bodyFile()], exec),
    "https://github.com/c/1",
  );
  assert.match(calls.at(-2)!.line, /pulls\/7\/comments\/11\/replies/);
});

test("reply on Forgejo warns but succeeds when the instance can't resolve", () => {
  const { exec } = fake([
    ...FORGEJO,
    ["tea pr view 3", json({ number: 3, author: "me", head_sha: "c9" })],
    ["tea pr review reply 3 20", {}],
    ["tea pr review resolve 3 20", { code: 1, stderr: "HTTP 405" }],
  ]);
  assert.equal(main(["reply", "20", "3", "--body-file", bodyFile()], exec), "replied to 20");
});

test("feedback refuses reviewer credentials even when they can access the repository", () => {
  const { exec, calls } = fake([["tea api user", json({ login: "agent_reviewer" })], ...FORGEJO]);
  assert.throws(() => main(["list", "3"], exec), /zakk/);
  assert.equal(
    calls.some((c) => c.line.includes(" pr ")),
    false,
  );
});
