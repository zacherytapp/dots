import assert from "node:assert/strict";
import test from "node:test";
import { initTheme, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { getKeybindings, visibleWidth, type TUI } from "@earendil-works/pi-tui";
import register from "../index.ts";
import type { panel } from "../panel.ts";
import { parseRound } from "../questions.ts";

const first = "❓ **Q1** - **Format**: Which format?\n\n➡️ Markdown";
const second = "❓ **Q2** — **Color**: Which color?\n➡️ Blue";
const late = "❓ **Q1** - **Storage**: Where?\n➡️ docs/";

test("rounds preserve options and code, ignore examples and require recommendations", () => {
  const code = "```ts\nQ9: ignored\n➡️ example\n```";
  const list = parseRound(
    `${code}\n${first}\n---\nQ2: Which?\n${code}\n**Recommendation:** B\n---\nQ3: missing`,
    "Main",
  );
  assert.equal(list.length, 2);
  assert.equal(list[0].question, "Format: Which format?");
  assert.equal(list[1].question, `Which?\n${code}`);
  assert.equal(list[1].recommendation, "B");
});

function harness() {
  initTheme("dark", false);
  const events = new Map(),
    commands = new Map();
  const branch: object[] = [],
    sent: string[] = [];
  const add = (entry: object) => branch.push({ id: String(branch.length), ...entry });
  const assistant = (content: string) =>
    add({ type: "message", message: { role: "assistant", stopReason: "stop", content } });
  type Screen = ReturnType<typeof panel>;
  type Factory = (
    tui: TUI,
    theme: Theme,
    keys: ReturnType<typeof getKeybindings>,
    done: (send: boolean) => void,
  ) => Screen;
  let screen: Screen,
    opens = 0;
  const ctx = {
    mode: "tui",
    sessionManager: { getBranch: () => branch },
    ui: {
      setStatus() {},
      notify(message: string, level: string) {
        if (level === "error") assert.fail(message);
      },
      custom(factory: Factory) {
        opens++;
        return new Promise((resolve) => {
          screen = factory(
            { requestRender() {}, terminal: { rows: 30 } } as TUI,
            { fg: (_, s) => s, bold: (s) => s } as Theme,
            getKeybindings(),
            resolve,
          );
        });
      },
    },
  };
  register({
    on(event: string, handler: unknown) {
      events.set(event, handler);
    },
    registerCommand(name: string, def: { handler: unknown }) {
      commands.set(name, def.handler);
    },
    appendEntry(customType: string, data: unknown) {
      add({ type: "custom", customType, data });
    },
    sendUserMessage(message: string) {
      sent.push(message);
    },
  } as unknown as ExtensionAPI);
  const emit = (name: string) => events.get(name)({}, ctx);
  const start = () => {
    add({
      type: "message",
      message: { role: "user", content: '<skill name="grill-with-docs" location="test">' },
    });
    emit("session_start");
    assistant(`${first}\n---\n${second}`);
    emit("agent_settled");
  };
  return {
    start,
    emit,
    sent,
    assistant,
    add,
    opens: () => opens,
    resume: () => commands.get("grill-answers")("", ctx),
    press(...keys: string[]) {
      for (const key of keys) screen.handleInput(key);
    },
    render(width = 80) {
      return screen.render(width);
    },
  };
}

test("late results preserve the editor, deduplicate echoes, and block incomplete submission", async () => {
  const h = harness();
  h.start();
  h.press("f", "n", "o");
  h.add({
    type: "custom_message",
    customType: "subagent-result",
    content: `[Agent Storage]\n${late}`,
  });
  h.assistant(late);
  h.emit("agent_settled");
  assert.equal(h.opens(), 1);
  h.press("t", "e", "\r", "y", "e", "緑", "\r", "r", "\r");
  assert.equal(h.sent.length, 0);
  assert.match(h.render().join("\n"), /Storage: Where/);
  h.press("y");
  for (const line of h.render(28)) assert.ok(visibleWidth(line) <= 28);
  h.press("\r");
  await Promise.resolve();
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0], /Accept: Markdown\nFeedback: note/);
  assert.match(h.sent[0], /My answer: 緑/);
  assert.match(h.sent[0], /Agent Storage · Q1/);
  h.emit("agent_settled");
  assert.equal(h.opens(), 1);
});

test("pause and reload preserve answers, pending arrivals and explicit submission", async () => {
  const h = harness();
  h.assistant(first);
  h.emit("agent_settled");
  assert.equal(h.opens(), 0);
  h.start();
  h.press("y", "\x1b");
  await Promise.resolve();
  h.assistant(late);
  h.emit("session_start");
  h.emit("agent_settled");
  assert.equal(h.opens(), 1);
  const resumed = h.resume();
  assert.match(h.render().join("\n"), /1\/3 answered/);
  h.press("y", "y");
  assert.equal(h.sent.length, 0);
  h.press("\r");
  await resumed;
  assert.equal(h.sent.length, 1);
});
