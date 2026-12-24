// Queues Vitest, Jest and Playwright runs started from a coding agent's shell behind
// ~/.local/bin/agent-heavy-slot. .zshenv preloads this into every Node process there through
// NODE_OPTIONS, because agents start tests in many ways: pnpm scripts, npx, node_modules/.bin.
// CommonJS, so that any Node version can load it. Whatever goes wrong here, the tests still run.
"use strict";

const LOOKS_ONLY =
  /^(--help|-h|--version|-v|--list|--listTests|--showConfig|--ui|--watch|--watchAll|-w)$/;

function isHeavy(script, args) {
  if (args.some((arg) => LOOKS_ONLY.test(arg))) return false;
  if (/\/vitest\/vitest\.mjs$/.test(script)) return !/^(list|init|watch|dev)$/.test(args[0] ?? "");
  if (/\/jest(-cli)?\/bin\/jest\.js$/.test(script)) return true;
  return /\/(playwright|@playwright\/test)\/cli\.js$/.test(script) && args[0] === "test";
}

function queue() {
  const { env, argv, execArgv, execPath } = process;
  if (env.AGENT_HEAVY_SLOT_HELD || !argv[1] || !process.execve || process.channel) return;
  if (!/vitest|jest|playwright|cli/.test(argv[1])) return;
  if (!require("node:worker_threads").isMainThread) return;
  const fs = require("node:fs");
  if (!isHeavy(fs.realpathSync(argv[1]), argv.slice(2))) return;
  const slot = require("node:path").join(
    require("node:os").homedir(),
    ".local/bin/agent-heavy-slot",
  );
  fs.accessSync(slot, fs.constants.X_OK);
  const command = [slot, "--exec", execPath, ...execArgv, ...argv.slice(1)];
  process.execve(slot, command);
}

try {
  queue();
} catch {
  // Not a test run we can queue.
}
