import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("gw and gpr share a per-project directory and never reuse a colliding slug", (t) => {
  const home = mkdtempSync(join(realpathSync(tmpdir()), "dots-worktrees-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, "sample app");
  const env = {
    HOME: home,
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
  };
  execFileSync("git", ["init", "-q", "-b", "main", cwd], { env });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "base",
    ],
    { env, cwd },
  );
  const result = spawnSync(
    "zsh",
    [
      "-f",
      "-c",
      `
   source "$1"
   set -e
   gw feat/auth
   [[ "$PWD" = "$HOME/.worktrees/sample app/feat-auth" ]]
   gw main
   [[ "$PWD" = "$HOME/sample app" ]]
   if gw feat-auth; then exit 2; fi
   gw feat/auth
   gh() { if [[ $2 = view ]]; then print 'fix/typo'; else [[ $2 = checkout ]]; fi }
   gpr 14
   [[ "$PWD" = "$HOME/.worktrees/sample app/pr-14-fix-typo" ]]
   gpr 14
 `,
      "test",
      resolve(".config/zsh/worktrees.zsh"),
    ],
    { cwd, env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
});
