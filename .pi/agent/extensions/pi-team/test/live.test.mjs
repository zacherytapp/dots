import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, symlink, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

// Real Pi sessions, deterministic local model. No API credentials or billable turns.
test(
  "Pi delivers a child question and a named coordinator reply",
  { timeout: 25000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "pi-team-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await mkdir(join(dir, "extensions"));
    await symlink(fileURLToPath(new URL("../", import.meta.url)), join(dir, "extensions/pi-team"));
    await symlink(
      fileURLToPath(new URL("../../pi-guardrails/", import.meta.url)),
      join(dir, "extensions/pi-guardrails"),
    );
    await writeFile(join(dir, ".env"), "synthetic fixture");
    const counts = join(dir, "counts");
    await writeFile(
      join(dir, "extensions/probe.ts"),
      `
    import { appendFileSync } from 'node:fs';
    export default function probe(pi) {
      let queried = false;
      pi.events.on('pi-sessions:children', ({ count }) => {
        appendFileSync(${JSON.stringify(counts)}, String(count));
        if (count === 1 && !queried) {
          queried = true;
          pi.events.emit('pi-sessions:query', {});
        }
      });
    }
  `,
    );
    const { promise, resolve, reject } = Promise.withResolvers();
    let spawned = false,
      checked = false,
      asked = false,
      replied = false,
      requests = 0;
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { messages, tools } = JSON.parse(body);
      const parent = tools?.some((t) => t.function.name === "Agent");
      const history = JSON.stringify(messages);
      if (!history.includes("MessageAgent accepts a teammate ID"))
        reject(new Error(`Missing team instructions for ${parent ? "parent" : "child"}`));
      const call = (name, args) => ({
        tool_calls: [
          {
            index: 0,
            id: `call_${requests}`,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      });
      let delta = { content: "Done." };
      if (++requests > 14) reject(new Error("Unexpected loop"));
      else if (parent && !spawned) {
        spawned = true;
        delta = call("Agent", {
          prompt: "Ask for a color.",
          description: "@paint Choose color",
          run_in_background: true,
        });
      } else if (!parent && !checked) {
        checked = true;
        delta = call("read", { path: ".env" });
      } else if (!parent && !asked) {
        if (
          !history.includes("Protected credential file.") ||
          history.includes("synthetic fixture")
        )
          reject(new Error("Child credential guard did not block the fixture read"));
        asked = true;
        delta = call("MessageAgent", { message: "Which color?" });
      } else if (
        parent &&
        !replied &&
        history.includes("[From teammate ") &&
        history.includes("Which color?")
      ) {
        replied = true;
        delta = call("MessageAgent", { agent_id: "@paint", message: "Use blue." });
      } else if (!parent && history.includes("[From coordinator]") && history.includes("Use blue."))
        resolve();
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const [part, finish_reason] of [
        [{ role: "assistant", ...delta }, null],
        [{}, delta.tool_calls ? "tool_calls" : "stop"],
      ]) {
        res.write(
          `data: ${JSON.stringify({ id: `msg${requests}`, model: "mock", object: "chat.completion.chunk", choices: [{ index: 0, delta: part, finish_reason }] })}\n\n`,
        );
      }
      res.end("data: [DONE]\n\n");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => {
      server.close();
      server.closeAllConnections();
    });
    await writeFile(
      join(dir, "models.json"),
      JSON.stringify({
        providers: {
          localtest: {
            api: "openai-completions",
            baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
            apiKey: "unused",
            models: [{ id: "mock" }],
          },
        },
      }),
    );
    const proc = spawn("pi", ["--mode", "rpc", "--no-session", "--model", "localtest/mock"], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        PI_CODING_AGENT_DIR: dir,
        PI_SKIP_VERSION_CHECK: "1",
      },
    });
    t.after(() => proc.kill());
    let log = "";
    for (const stream of [proc.stdout, proc.stderr])
      stream.on("data", (data) => {
        log = (log + data).slice(-3500);
      });
    proc.on("error", reject);
    proc.on("exit", () => reject(new Error(log)));
    proc.stdin.write(
      JSON.stringify({ type: "prompt", message: "Delegate color selection." }) + "\n",
    );
    const timer = setTimeout(() => reject(new Error(`${requests} model calls; ${log}`)), 15000);
    t.after(() => clearTimeout(timer));
    await promise;
    assert.ok(spawned && asked && replied);
    // The first 1 is spontaneous, the second answers the query. A retained child is idle.
    for (let i = 0; i < 40; i++) {
      if ((await readFile(counts, "utf8")).endsWith("0")) break;
      await delay(50);
    }
    assert.match(await readFile(counts, "utf8"), /^011(01)*0$/);
  },
);
