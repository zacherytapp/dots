import assert from "node:assert/strict";
import test from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { dashboard } from "../dashboard.ts";
import type { Row } from "../registry.ts";

test("rapid navigation only repaints selection rows until crossing a page", (t) => {
  const rows: Row[] = Array.from({ length: 100 }, (_, i) => ({
    key: String(i),
    name: `Session-${i}`,
    cwd: "/project",
    status: "stopped",
    children: 0,
    started: 0,
    updated: 0,
    pid: 1,
  }));
  const plain = (_color: string, label: string) => label;
  const view = dashboard(
    { terminal: { rows: 26 }, requestRender() {} } as TUI,
    { fg: plain, bg: plain, bold: String } as unknown as Theme,
    () => assert.fail("unexpected close"),
    () => rows,
    () => "0",
  );
  t.after(view.dispose);
  let frame = view.render(120);
  for (let i = 1; i < rows.length; i++) {
    view.handleInput("\x1b[B");
    const next = view.render(120);
    assert.ok(next.some((line) => line.includes(`› Session-${i} `)));
    if (i % 20 !== 0) {
      assert.equal(next.filter((line, index) => line !== frame[index]).length, 2);
    }
    frame = next;
  }
  view.handleInput("\x1b[B");
  assert.ok(view.render(120).some((line) => line.includes("› Session-0 ")));
  view.handleInput("\x1b[A");
  assert.ok(view.render(120).some((line) => line.includes("› Session-99 ")));
});
