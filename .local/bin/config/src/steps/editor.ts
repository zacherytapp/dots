// Neovim: plugins at the versions in lazy-lock.json, so the first real launch
// starts with every plugin (and blink.cmp's prebuilt matcher) in place.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { note } from "../lib/log.ts";
import type { Context } from "../lib/context.ts";

/** Neovim 0.11+ is the floor (vim.lsp.config, vim.diagnostic.jump). */
export const MIN_NVIM_MINOR = 11;

export function nvimVersion(ctx: Context, nvim = "nvim"): [number, number] | null {
  const res = ctx.user.capture(nvim, ["--version"]);
  const m = /NVIM v(\d+)\.(\d+)/.exec(res.stdout);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export function pluginsMatchLock(ctx: Context, lockText: string): boolean {
  const locked = JSON.parse(lockText) as Record<string, { commit?: string }>;
  const root = ctx.user.path(".local", "share", "nvim", "lazy");
  if (!locked["lazy.nvim"]) return false;
  const behind = Object.entries(locked).filter(([name, { commit }]) => {
    const dir = join(root, name);
    if (!existsSync(join(dir, ".git"))) return true;
    const head = ctx.user.capture("git", ["-C", dir, "rev-parse", "HEAD"]);
    return head.status !== 0 || head.stdout.trim() !== commit;
  });
  if (behind.length > 0) note(`not at the locked commit: ${behind.map(([n]) => n).join(" ")}`);
  return behind.length === 0;
}

export function syncNeovimPlugins(ctx: Context): void {
  const { user } = ctx;
  const config = user.path(".config", "nvim", "init.lua");
  if (!existsSync(config)) throw new Error(`${config} is missing; run the stow step first`);
  const version = nvimVersion(ctx);
  if (!version) throw new Error("nvim is not installed");
  if (version[0] === 0 && version[1] < MIN_NVIM_MINOR) {
    throw new Error(`nvim 0.${version[1]} is too old; the config needs 0.${MIN_NVIM_MINOR}+`);
  }

  const lock = user.path(".config", "nvim", "lazy-lock.json");
  const before = user.readFile(lock);
  // a re-run with every plugin already at its locked commit changes nothing
  // (lazy regenerates helptags and readmes on each restore, so don't call it)
  if (before === null) throw new Error(`Missing Neovim lockfile: ${lock}`);
  restorePlugins(ctx, before, lock);
  user.preserving(lock, () => runNeovim(ctx, "install"));
}

// Disable interactive install hooks before init.lua. A Lua error normally exits
// headless Neovim successfully, so only completed checks may quit with 0.
function runNeovim(ctx: Context, mode: "restore" | "install" | "verify"): void {
  const commands =
    mode === "restore"
      ? ["+Lazy! restore", "+qa"]
      : [`+lua require('util.provision')(${mode === "install"})`, "+cq!"];
  const limit = { restore: "10m", install: "28m", verify: "1m" };
  ctx.user.run(
    "timeout",
    [
      "--kill-after=10s",
      limit[mode],
      "nvim",
      "--headless",
      "--cmd",
      `let g:dots_provision='${mode}'`,
      ...commands,
    ],
    { input: "" },
  );
}

export function verifyNeovim(ctx: Context): boolean {
  runNeovim(ctx, "verify");
  return true;
}

function restorePlugins(ctx: Context, before: string, lock: string): void {
  const { user } = ctx;
  if (pluginsMatchLock(ctx, before)) return note("neovim plugins already match lazy-lock.json");

  // Lazy restores other plugins but leaves its own stable bootstrap at HEAD.
  // Start Neovim with the locked manager, even on a fresh install.
  const lazy = user.path(".local/share/nvim/lazy/lazy.nvim");
  const commit: unknown = JSON.parse(before)["lazy.nvim"]?.commit;
  if (typeof commit !== "string" || !/^[a-f0-9]{40}$/.test(commit))
    throw new Error("Missing or invalid lazy.nvim lock revision");
  if (!existsSync(lazy))
    user.run("git", [
      "clone",
      "--filter=blob:none",
      "--no-checkout",
      "https://github.com/folke/lazy.nvim.git",
      lazy,
    ]);
  if (!existsSync(join(lazy, ".git"))) throw new Error("Expected a Git checkout at " + lazy);
  const head = user.capture("git", ["-C", lazy, "rev-parse", "HEAD"]);
  if (
    head.status !== 0 ||
    head.stdout.trim() !== commit ||
    !existsSync(join(lazy, "lua/lazy/init.lua"))
  ) {
    if (!user.succeeds("git", ["-C", lazy, "cat-file", "-e", commit + "^{commit}"]))
      user.run("git", ["-C", lazy, "fetch", "origin", commit]);
    user.run("git", ["-C", lazy, "checkout", "--detach", commit]);
    if (pluginsMatchLock(ctx, before)) return note("neovim plugins match lazy-lock.json");
  }

  // `Lazy! restore` checks plugins out at the lockfile's commits. lazy rewrites
  // the lockfile after it runs, and it is the repo's tracked file, so put back
  // anything it changed.
  user.preserving(lock, () => {
    try {
      runNeovim(ctx, "restore");
    } finally {
      // headless nvim leaves its last message without a newline
      process.stdout.write("\n");
    }
  });
  if (!pluginsMatchLock(ctx, before))
    throw new Error("Neovim restore left missing or mismatched plugins (see above)");
  note("neovim plugins match lazy-lock.json");
}
