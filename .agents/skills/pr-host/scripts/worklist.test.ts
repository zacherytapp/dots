import assert from "node:assert/strict";
import { test } from "node:test";
import type { Thread } from "./hosts.ts";
import { worklist } from "./worklist.ts";

const thread = (over: Partial<Thread>): Thread => ({
  id: "1",
  path: "",
  line: null,
  author: null,
  url: null,
  body: "",
  ...over,
});

test("worklist lists threads, failing checks and review findings compactly", () => {
  const out = worklist(
    {
      unresolvedThreads: [
        thread({ id: "7", path: "a.go", line: 12, author: "bot", body: "Nit: leaks\nwhitespace" }),
        thread({ id: 8, author: "bob", body: "rename this" }),
        thread({ id: "9", path: "c.go", body: "file-level comment" }),
      ],
      checks: { failing: ["lint"] },
    },
    "## Review\n- **blocker** duplicate helper in b.go\n- nit: naming\nprose line",
  );
  assert.equal(
    out.split("\n").join("|"),
    [
      "nit 7 a.go:12 bot Nit: leaks whitespace",
      "blocker 8 - bob rename this",
      "blocker 9 c.go - file-level comment",
      "check lint - - failing",
      "blocker - - review duplicate helper in b.go",
      "nit - - review naming",
    ].join("|"),
  );
});

test("worklist is empty for a PR with nothing outstanding", () => {
  assert.equal(worklist({ unresolvedThreads: [], checks: { failing: [] } }), "");
});

test("worklist truncates long thread bodies to one excerpt", () => {
  const out = worklist({
    unresolvedThreads: [thread({ body: "x ".repeat(200) })],
    checks: { failing: [] },
  });
  const excerpt = out.split(" ").slice(4).join(" ");
  assert.equal(excerpt.length, 160);
  assert.ok(excerpt.endsWith("…"));
});
