import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { registerNaming } from "../naming.ts";

function fixture() {
  const hooks: Record<string, Function> = {};
  const calls: any[] = [];
  const titles: string[] = [];
  const usage: any[] = [];
  let manual = "";
  const pi = {
    on: (name: string, handler: Function) => {
      hooks[name] = handler;
    },
    getSessionName: () => manual || titles.at(-1),
    setSessionName: (title: string) => titles.push(title),
    appendUsage: (record: unknown) => usage.push(record),
  };
  const ctx = {
    mode: "tui",
    model: { provider: "openai" },
    sessionManager: { getBranch: () => [] },
    modelRegistry: {
      isUsingOAuth: () => true,
      find: (provider: string, id: string) => ({ provider, id }),
      complete: (model: unknown, input: unknown, options: unknown) =>
        new Promise((resolve) => {
          calls.push({
            model,
            input,
            options,
            answer: (text: string) =>
              resolve({
                stopReason: "stop",
                content: [{ type: "text", text }],
              }),
          });
        }),
    },
  };
  registerNaming(pi as any);
  const start = () =>
    hooks.before_agent_start({ messageType: "user", prompt: "Fix login token=secret123" }, ctx);
  return {
    start,
    calls,
    titles,
    usage,
    hooks,
    ctx,
    rename: () => {
      manual = "My title";
    },
  };
}

test("titles are non-blocking, bounded, redacted and saved just once", async () => {
  const f = fixture();
  assert.equal(f.start(), undefined);
  f.start();
  const call = f.calls[0];
  assert.equal(call.model.provider, "openai");
  assert.doesNotMatch(JSON.stringify(call.input), /secret123/);
  call.answer("“Fix login redirect”\nextra");
  await setImmediate();
  f.start();
  assert.deepEqual(f.titles, ["Fix login redirect"]);
  assert.equal(f.calls.length, 1);
  assert.equal(f.usage.length, 1);
});

test("manual names and switched sessions win a race with a late title", async () => {
  for (const event of ["session_info_changed", "session_shutdown"]) {
    const f = fixture();
    f.start();
    f.hooks[event]();
    assert.ok(f.calls[0].options.signal.aborted);
    f.calls[0].answer("Too late");
    await setImmediate();
    assert.deepEqual(f.titles, []);
  }
  const f = fixture();
  f.rename();
  f.start();
  assert.equal(f.calls.length, 0);
});

test("a vague greeting allows one later attempt and non-TUI jobs never get titles", async () => {
  const f = fixture();
  f.ctx.mode = "print";
  f.start();
  assert.equal(f.calls.length, 0);
  f.ctx.mode = "tui";
  f.start();
  f.calls[0].answer("NONE");
  await setImmediate();
  f.start();
  f.calls[1].answer("Fix login redirects");
  await setImmediate();
  assert.deepEqual(f.titles, ["Fix login redirects"]);
});
