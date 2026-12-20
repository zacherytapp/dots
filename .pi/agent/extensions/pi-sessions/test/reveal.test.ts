import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { captureTui, reveal } from "../finder/reveal.ts";

test("reveal measures the fullscreen document and distinguishes live prompts, tool calls and results", async () => {
  const messages = [
    { role: "user", content: "repeat" },
    { role: "user", content: [{ type: "text", text: "repeat" }] },
    { role: "assistant", timestamp: 123 },
    { role: "toolResult", toolCallId: "call" },
    { role: "bashExecution", command: "pwd" },
  ];
  const entries = messages.map((message, i) => ({ type: "message", id: String(i), message }));
  const ctx = {
    sessionManager: { buildContextEntries: () => entries },
  } as unknown as ExtensionContext;
  const render = (width: number) => {
    assert.equal(width, 79);
    return ["one", "two"];
  };
  const chat = {
    children: [
      { render, text: "repeat", messageId: "0" },
      { render, text: "repeat", messageId: undefined },
      { render, lastMessage: { timestamp: 123 } },
      { render, toolCallId: "call" },
      { render, command: "pwd" },
    ],
  };
  const offsets: number[] = [];
  const view = {
    primary: true,
    children: [{ children: [{ render }, { render }, chat] }],
    viewportHeight: 0,
    getContentWidth: (columns: number) => columns - 1,
    scrollTo: (row: number) => offsets.push(row),
  };
  const tui = {
    mode: "fullscreen",
    layoutRoot: { children: [view] },
    terminal: { columns: 80 },
    renderNow() {
      view.viewportHeight = 8;
    },
    requestRender() {},
  };
  captureTui(tui as unknown as TUI);
  for (const entry of entries) assert.equal(await reveal(ctx, entry.id), true);
  assert.equal(await reveal(ctx, "2", "call"), true);
  assert.equal(await reveal(ctx, "missing"), false);
  tui.mode = "regular";
  assert.equal(await reveal(ctx, "0"), false);
  tui.mode = "fullscreen";
  tui.layoutRoot.children.length = 0;
  assert.equal(await reveal(ctx, "0"), false);
  assert.deepEqual(offsets, [4, 6, 8, 10, 12, 10]);
});
