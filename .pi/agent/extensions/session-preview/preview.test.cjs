// Run with NODE_PATH pointing at Pi's node_modules: node --test preview.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createJiti } = require("jiti");
const { default: extension, isSSH } = createJiti(__filename)("./index.ts");

test("SSH indicators, not agent forwarding alone", () => {
  for (const name of ["SSH_CLIENT", "SSH_TTY", "SSH_CONNECTION"]) assert.ok(isSSH({ [name]: "x" }));
  assert.equal(isSSH({ SSH_AUTH_SOCK: "x" }), false);
});

test("session routing, consent, conflicts, reuse, and shutdown", async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), "pi-preview-"));
  const original = process.env;
  process.env = { ...original, PATH: `${dir}:${original.PATH}`, SSH_TTY: "test" };
  t.after(() => {
    process.env = original;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const port = server.address().port;
  const url = `https://test.example.ts.net:${port}`;
  fs.writeFileSync(
    join(dir, "tailscale"),
    `#!/bin/sh
[ "$*" = "serve --https=${port} http://127.0.0.1:${port}" ] || exit 1
trap 'echo stopped > "${dir}/done"; exit 0' INT
echo started >> "${dir}/calls"
echo 'Available within your tailnet:'
echo '${url}/'
echo 'Press Ctrl+C to exit.'
while :; do sleep 0.05; done
`,
    { mode: 0o700 },
  );
  const events = {};
  let command,
    tool,
    consent = false,
    online = false,
    config = {},
    queries = 0;
  const ctx = { hasUI: true, ui: { notify() {}, setStatus() {}, confirm: async () => consent } };
  extension({
    on: (name, fn) => {
      events[name] = fn;
    },
    registerCommand: (_, def) => {
      command = (arg) => def.handler(arg, ctx);
    },
    registerTool: (def) => {
      tool = () => def.execute("id", { port }, undefined, undefined, ctx);
    },
    async exec(_, args) {
      queries++;
      const state = {
        BackendState: "Running",
        Self: { Online: online, DNSName: "test.example.ts.net." },
      };
      return { code: 0, stdout: JSON.stringify(args[0] === "status" ? state : config) };
    },
  });
  t.after(() => events.session_shutdown());
  events.session_start({}, ctx);
  await command("local");
  assert.equal((await tool()).details.url, `http://localhost:${port}`);
  assert.equal(queries, 0);
  await command("auto");
  await assert.rejects(tool(), /offline/);
  online = true;
  await assert.rejects(tool(), /cancelled/);
  consent = true;
  config = { Foreground: { other: { TCP: { [port]: {} } } } };
  await assert.rejects(tool(), /already configured/);
  config = { TCP: { 443: {} } };
  assert.equal((await tool()).details.url, url);
  assert.equal((await tool()).details.url, url);
  assert.equal(fs.readFileSync(join(dir, "calls"), "utf8"), "started\n");
  events.session_shutdown();
  for (let i = 0; i < 50 && !fs.existsSync(join(dir, "done")); i++)
    await new Promise((r) => setTimeout(r, 20));
  assert.ok(fs.existsSync(join(dir, "done")));
});
