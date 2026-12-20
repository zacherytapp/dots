import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { searchIndex } from "../finder/client.ts";
import { searchCurrent } from "../finder/current.ts";
import { parseQuery, type Role } from "../finder/query.ts";

const entries = [
  { type: "session", cwd: "/home/test/Dotfiles" },
  {
    type: "message",
    id: "one",
    parentId: null,
    message: { role: "user", content: "Hi 👋 two words", timestamp: 1 },
  },
  {
    type: "message",
    id: "two",
    parentId: "one",
    message: {
      role: "assistant",
      timestamp: 2,
      content: [
        { type: "thinking", thinking: "hidden" },
        { type: "text", text: "Two more words" },
        { type: "toolCall", id: "cmd", name: "bash", arguments: { command: "echo yes" } },
        {
          type: "toolCall",
          id: "patch",
          name: "edit",
          arguments: { path: "notes", edits: [{ newText: "résumé" }] },
        },
      ],
    },
  },
  {
    type: "message",
    id: "three",
    parentId: "two",
    message: {
      role: "toolResult",
      toolName: "bash",
      toolCallId: "cmd",
      timestamp: 3,
      content: [
        { type: "text", text: "output yes" },
        { type: "image", data: "hidden" },
      ],
    },
  },
  {
    type: "message",
    id: "side",
    parentId: "one",
    message: { role: "bashExecution", command: "echo hello", timestamp: 4 },
  },
  { type: "session_info", name: "Example" },
];
const jsonl = (items: unknown[]) => items.map((item) => JSON.stringify(item) + "\n").join("");

test("current search includes sibling branches, separates tool calls and only falls back if every literal search failed", () => {
  const find = (input: string, role: Role = "all") =>
    searchCurrent(entries, { cwd: "/test" }, parseQuery(input, role));
  assert.deepEqual(
    find("", "user").map((hit) => hit.id),
    ["side", "one"],
  );
  assert.deepEqual(
    find("two words").map((hit) => hit.id),
    ["two", "one"],
  );
  assert.deepEqual(
    find('"two words"').map((hit) => hit.id),
    ["one"],
  );
  assert.deepEqual(
    find("Two words").map((hit) => hit.id),
    ["two"],
  );
  assert.equal(find("llm: twmr")[0].text, "Two more words");
  assert.equal(find("a: hidden").length, 0);
  assert.equal(find("tc:edit résumé")[0].toolCallId, "patch");
  assert.equal(find("t:bash yes").length, 2);
  assert.equal(find("result: output")[0].toolCallId, "cmd");
  assert.equal(find("echo", "tools")[0].text, "bash: echo yes");
});

function fixture(t: TestContext) {
  const agent = mkdtempSync(join(tmpdir(), "pi-search-"));
  t.after(() => rmSync(agent, { recursive: true, force: true }));
  const dir = join(agent, "sessions", "--dir--");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "session.jsonl");
  writeFileSync(file, jsonl(entries));
  const find = (q: string, signal = new AbortController().signal) =>
    searchIndex(agent, parseQuery(q), signal);
  return { file, agent, find };
}

test("worker verifies trigrams and short terms against the correct JSONL bytes, without storing previews", async (t) => {
  const { agent, file, find } = fixture(t);
  const [hit] = await find("cwd:dotfiles tc:edit résumé");
  assert.equal(hit.file, file);
  assert.equal(hit.name, "Example");
  assert.equal(hit.toolCallId, "patch");
  assert.match(hit.text, /notes/);
  assert.equal((await find("cwd:other")).length, 0);
  assert.equal((await find("tr:bash yes"))[0].text, "output yes");
  assert.equal((await find("t:bash yes")).length, 2);
  assert.equal((await find("hidden")).length, 0);
  assert.equal((await find("u: hi 👋"))[0].id, "one");
  assert.equal((await find('"two words"')).length, 1);
  assert.equal((await find('"TWO WORDS"')).length, 0);
  assert.equal((await find("twmr")).length, 0);
  const db = new DatabaseSync(join(agent, "cache", "session-finder", "index.sqlite"), {
    readOnly: true,
  });
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM grams").get()?.n, 6);
    assert.equal(db.prepare("SELECT text FROM grams LIMIT 1").get()?.text, null);
  } finally {
    db.close();
  }
});

test("incremental indexing retries unfinished entries, resets replaced or truncated files, and removes deleted files", async (t) => {
  const { file, find } = fixture(t);
  assert.equal((await find("")).length, 6);
  const more = jsonl([
    { type: "message", id: "new", message: { role: "user", content: "abc bcd cde" } },
  ]);
  appendFileSync(file, "bad json\n" + more.slice(0, 25));
  assert.equal((await find("")).length, 6);
  appendFileSync(file, more.slice(25) + jsonl([{ type: "session_info", name: "Renamed" }]));
  assert.equal((await find("abcde")).length, 0); // All trigrams exist, but not in order.
  assert.equal((await find("abc"))[0].name, "Renamed");
  assert.equal((await find("")).length, 7);
  writeFileSync(file, more);
  assert.deepEqual(
    (await find("")).map((h) => h.id),
    ["new"],
  );
  renameSync(file, `${file}.old`);
  writeFileSync(file, jsonl(entries));
  assert.equal((await find("")).length, 6);
  rmSync(file);
  assert.equal((await find("")).length, 0);
});

test("aborting a worker request does not stop a subsequent search", async (t) => {
  const { find } = fixture(t);
  const controller = new AbortController();
  const pending = find("yes", controller.signal);
  controller.abort();
  assert.deepEqual(await pending, []);
  assert.equal((await find("yes")).length, 2);
});

test("long tool results crossing read boundaries retain multibyte content and subsequent offsets", async (t) => {
  const { file, find } = fixture(t);
  const text = "🙂".repeat(135_000) + " final-marker";
  writeFileSync(
    file,
    jsonl([
      {
        type: "message",
        id: "big",
        message: { role: "toolResult", toolName: "bash", content: [{ type: "text", text }] },
      },
      ...entries,
    ]).trimEnd(),
  );
  const [long] = await find("tr:bash final-marker");
  assert.equal(long.text, text);
  assert.equal((await find("hi"))[0].name, "Example");
});

test("search ranks across sessions, applies cwd before the result limit, and matches punctuation literally", async (t) => {
  const { agent, find } = fixture(t);
  const dir = join(agent, "sessions", "--other--");
  mkdirSync(dir);
  const file = join(dir, "session.jsonl");
  writeFileSync(
    file,
    jsonl([
      { type: "session", cwd: "/other project" },
      ...Array.from({ length: 251 }, (_, i) => ({
        type: "message",
        id: `id${i}`,
        message: { role: "user", timestamp: 20 + i, content: `path/*.ts ${i}` },
      })),
    ]),
  );
  const recent = await find("");
  assert.equal(recent.length, 250);
  assert.equal(recent[0].id, "id250");
  assert.equal((await find("cwd:dotfiles")).length, 6);
  assert.deepEqual(
    (await find('cwd:"other project" "/*.ts 123"')).map((h) => h.id),
    ["id123"],
  );
});
