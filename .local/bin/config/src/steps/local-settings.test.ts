import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { syncNeovimPlugins, verifyNeovim } from "./editor.ts";
import type { Context } from "../lib/context.ts";

function home(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "dots-local-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("Claude restores optional local hooks alongside updated shared guards", (t) => {
  const cwd = home(t);
  execFileSync("git", ["init", "-q"], { cwd });
  const filter = (action: string, input: unknown) =>
    JSON.parse(
      execFileSync(resolve(".local/bin/config/local-keys.sh"), [action, ".claude/settings.json"], {
        cwd,
        input: JSON.stringify(input),
        encoding: "utf8",
      }),
    );
  const guard = { hooks: [{ command: "guard" }] };
  const orca = { hooks: [{ command: "$HOME/.orca/agent-hooks/claude-hook.sh" }] };
  const local = { autoMode: {}, remoteControlAtStartup: true };
  const shared = filter("clean", {
    ...local,
    hooks: { Stop: [guard, orca], SessionStart: [orca] },
  });
  assert.deepEqual(shared, { hooks: { Stop: [guard] } });
  const updated = { hooks: [{ command: "new guard" }] };
  shared.hooks.Stop = [updated];
  assert.deepEqual(filter("smudge", shared), {
    ...local,
    hooks: { Stop: [updated, orca], SessionStart: [orca] },
  });
});

test("Bash loads machine settings once in login and non-login interactive shells", (t) => {
  const HOME = home(t);
  for (const file of [".bashrc", ".profile", ".bash_profile"]) copyFileSync(file, join(HOME, file));
  mkdirSync(join(HOME, ".config/shell"), { recursive: true });
  writeFileSync(join(HOME, ".config/shell/local.sh"), "echo loaded\n");
  for (const login of [true, false]) {
    const args = login
      ? ["--login", "--noprofile", "--norc", "-ic", '. "$HOME/.bash_profile"']
      : ["--norc", "-ic", '. "$HOME/.bashrc"'];
    assert.equal(
      execFileSync("bash", args, {
        env: { HOME, PATH: "/usr/bin:/bin" },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
      "loaded\n",
    );
  }
});

test("noninteractive Zsh loads nvm without replacing an inherited version", (t) => {
  const HOME = home(t);
  copyFileSync(".zshenv", join(HOME, ".zshenv"));
  const nvm = join(HOME, ".config/nvm");
  mkdirSync(nvm, { recursive: true });
  writeFileSync(join(nvm, "nvm.sh"), 'export NVM_BIN="$NVM_DIR/default/bin"\n');
  for (const mode of ["-c", "-lc"]) {
    for (const NVM_BIN of ["", "/selected/bin"]) {
      const output = execFileSync("zsh", [mode, 'print -r -- "$NVM_BIN"'], {
        env: { HOME, NVM_BIN, PATH: "/usr/bin:/bin" },
        encoding: "utf8",
      });
      assert.equal(output.trim(), NVM_BIN || join(nvm, "default/bin"));
    }
  }
});

test("Neovim verifies missing plugins and wrong revisions after a zero-exit restore", (t) => {
  const root = home(t);
  const path = (...parts: string[]) => join(root, ...parts);
  mkdirSync(path(".config/nvim"), { recursive: true });
  writeFileSync(path(".config/nvim/init.lua"), "");
  const lazy = path(".local/share/nvim/lazy");
  mkdirSync(join(lazy, "lazy.nvim/.git"), { recursive: true });
  mkdirSync(join(lazy, "lazy.nvim/lua/lazy"), { recursive: true });
  writeFileSync(join(lazy, "lazy.nvim/lua/lazy/init.lua"), "");
  let manager = "a".repeat(40);
  let restores = 0;
  const runs: string[] = [];
  let head = "wrong";
  const ctx = {
    user: {
      path,
      readFile: () =>
        JSON.stringify({ "lazy.nvim": { commit: "b".repeat(40) }, plugin: { commit: "ok" } }),
      capture: (cmd: string, args: string[]) => ({
        status: 0,
        stdout: cmd === "nvim" ? "NVIM v0.11.0" : args[1]?.endsWith("lazy.nvim") ? manager : head,
      }),
      preserving: (_: string, fn: () => void) => fn(),
      succeeds: () => true,
      run: (cmd: string, args: string[]) => {
        if (cmd === "git") {
          assert.deepEqual(args.slice(2), ["checkout", "--detach", "b".repeat(40)]);
          manager = args[4]!;
        } else {
          assert.equal(cmd, "timeout");
          assert.ok(args.includes("--cmd"));
          if (args.includes("+Lazy! restore")) restores++;
          else {
            assert.equal(args.at(-1), "+cq!");
            runs.push(args.at(-2)!);
          }
        }
      },
    },
  } as unknown as Context;
  assert.throws(() => syncNeovimPlugins(ctx), /restore left/);
  mkdirSync(join(lazy, "plugin/.git"), { recursive: true });
  assert.throws(() => syncNeovimPlugins(ctx), /restore left/);
  head = "ok";
  syncNeovimPlugins(ctx);
  syncNeovimPlugins(ctx);
  verifyNeovim(ctx);
  assert.deepEqual(
    runs,
    [true, true, false].map((install) => `+lua require('util.provision')(${install})`),
  );
  assert.equal(restores, 2);
});

test("headless provisioning waits for callbacks and reports individual failures", (t) => {
  const cwd = home(t);
  const fixture = join(cwd, "fixture.lua");
  const provision = resolve(".config/nvim/lua/util/provision.lua");
  writeFileSync(
    fixture,
    `
local opts = {
  ["mason.nvim"] = { ensure_installed = { "bad", "stuck", "bad" } },
  ["nvim-treesitter"] = { ensure_installed = { "absent" } },
  ["nvim-lspconfig"] = { servers = { missing = {}, ignored = { enabled = false } } },
}
package.loaded["lazy"] = { load = function() end }
package.loaded["lazy.core.config"] = { plugins = opts }
package.loaded["lazy.core.plugin"] = { values = function(plugin) return plugin end }
package.loaded["util.lsp_enable"] = { enabled = {} }
package.loaded["mason-registry"] = {
  refresh = function(cb) vim.defer_fn(function() cb(true) end, 1) end,
  is_installed = function() return false end,
  get_package = function(name)
    return {
      is_installed = function() return false end,
      install = function(_, _, cb)
        if name == "bad" then vim.defer_fn(function() cb(false, "download failed") end, 1) end
      end,
    }
  end,
}
local wait = vim.wait
vim.wait = function(ms, condition) return wait(math.min(ms, 100), condition) end
package.loaded["nvim-treesitter.config"] = { get_install_dir = function() return "." end }
package.loaded["nvim-treesitter"] = { install = function()
  return { wait = function(_, timeout) assert(timeout > 0) return false end }
end }
dofile(${JSON.stringify(provision)})(true)
`,
  );
  const res = spawnSync(
    "nvim",
    ["--headless", "-u", "NONE", "-i", "NONE", "+luafile fixture.lua", "+cq!"],
    {
      cwd,
      env: { HOME: cwd, PATH: process.env.PATH },
      encoding: "utf8",
      timeout: 5000,
    },
  );
  if ((res.error as NodeJS.ErrnoException)?.code === "ENOENT") return t.skip("needs nvim");
  assert.equal(res.status, 1, res.stderr);
  assert.match(res.stderr, /Mason bad: .*download failed/);
  assert.match(res.stderr, /Mason stuck: timeout/);
  assert.match(res.stderr, /parser absent:/);
  assert.match(res.stderr, /LSP missing:/);
  assert.doesNotMatch(res.stderr, /ignored|Mason registry:/);
});
