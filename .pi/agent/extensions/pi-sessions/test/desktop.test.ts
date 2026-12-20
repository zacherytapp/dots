import assert from "node:assert/strict";
import test from "node:test";
import { activity, passthrough, route, snapshot } from "../desktop.mjs";

const root = { id: "123-456", project: "test", status: "working", children: 0 };
function capture() {
  const notices: unknown[][] = [],
    pulses: string[][] = [];
  const session = () =>
    activity({
      remote: true,
      send: (...args: unknown[]) => notices.push(args),
      command: (cmd: string, args: string[]) => pulses.push([cmd, ...args.slice(-2)]),
    });
  return { session, pulses, notices };
}

test("SSH and persistent Herdr Core do not trust a server display", () => {
  const env = { WAYLAND_DISPLAY: "wayland-1" };
  assert.equal(route(env), "local");
  assert.equal(route({ ...env, SSH_CONNECTION: "remote" }), "terminal");
  assert.equal(route({ ...env, HC_TERMINAL_ID: "t1" }), "bridge");
  assert.equal(route({ ...env, HC_TERMINAL_ID: "t1", PI_DESKTOP: "local" }), "local");
  assert.equal(
    passthrough("\x1b]777;notify;Pi;ok\x07", "tmux"),
    "\x1bPtmux;\x1b\x1b]777;notify;Pi;ok\x07\x1b\\",
  );
});

test("worker updates never toast; waiting and done fire once per root, idle clears only that root", async () => {
  const { session, pulses, notices } = capture();
  const a = session(),
    b = session();
  a.update(root);
  b.update({ ...root, id: "234-567" });
  a.update({ ...root, children: 2 });
  a.update({ ...root, status: "waiting" });
  a.update({ ...root, status: "waiting" });
  a.update({ ...root, children: 1, outcome: "done" });
  a.update({ ...root, status: "idle", outcome: "done" });
  a.update({ ...root, status: "idle", outcome: "done" });
  await a.close();
  assert.deepEqual(
    notices.map((n) => n[1]),
    ["Input needed", "Ready for input"],
  );
  assert.ok(pulses.some((p) => p[2].startsWith("Pi+2,")));
  assert.deepEqual(
    pulses.filter((p) => p[1] === "session_end").map((p) => p[2].split(",")[5]),
    ["pi-123-456"],
  );
  await b.close();
  assert.match(pulses.at(-1)![2], /pi-234-567,/);
});

test("cancel is quiet, errors and failed tasks are distinct; no private contents on the wire", async () => {
  const { session, notices } = capture();
  const a = session();
  const s = snapshot({
    pid: 123,
    started: 456,
    cwd: "/private/test;\x07",
    name: "private",
    key: "private",
    label: "private",
    status: "working",
    children: 0,
    failedTask: "task-ABC123",
  });
  assert.doesNotMatch(JSON.stringify(s), /private|;|\\u0007/);
  a.update(root);
  a.update(s);
  a.update(s);
  a.update({ ...s, status: "idle", outcome: "aborted" });
  a.update(root);
  a.update({ ...root, status: "idle", outcome: "error" });
  await a.close();
  assert.deepEqual(
    notices.map((n) => n[1]),
    ["Background task-ABC123 failed", "Session failed"],
  );
});

test("bridge producers never call host desktop services and terminal requests only send OSC", async () => {
  const { session, pulses, notices } = capture();
  const a = session();
  a.update(root, "bridge");
  a.update({ ...root, status: "waiting" }, "bridge");
  a.update(root, "terminal");
  a.update({ ...root, status: "idle", outcome: "done" }, "terminal");
  await a.close();
  assert.deepEqual(pulses, []);
  assert.deepEqual(notices, [["Pi · test", "Ready for input", true]]);
});
