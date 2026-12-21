import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { repoDir, type Context } from "../lib/context.ts";
import { configureGit } from "./identity.ts";

test("stowed Git preferences stay shared and the installer fills only missing local identity", (t) => {
  const home = mkdtempSync(join(tmpdir(), "dots-git-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const repo = join(home, "repo");
  mkdirSync(repo);
  const config = readFileSync(join(repoDir, ".gitconfig"), "utf8");
  assert.doesNotMatch(config, /^\s*\[(?:user|credential|github)\b/im);
  writeFileSync(join(repo, ".gitconfig"), config);
  symlinkSync(join(repo, ".gitconfig"), join(home, ".gitconfig"));
  const env = { HOME: home, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1" };
  const user = {
    path: (...parts: string[]) => join(home, ...parts),
    mkdir: (path: string) => mkdirSync(path, { recursive: true }),
    succeeds: (cmd: string, args: string[]) =>
      spawnSync(cmd, args, { env, cwd: home }).status === 0,
    run: (cmd: string, args: string[]) =>
      execFileSync(cmd, args, { env, cwd: home, encoding: "utf8" }),
  };
  const settings = { userName: "Local Name", userEmail: "local@example.invalid" };
  const ctx = { user, settings, repoDir: repo } as unknown as Context;
  configureGit(ctx);
  settings.userName = "Other";
  configureGit(ctx);
  assert.equal(
    user.run("git", ["config", "--global", "--includes", "user.name"]).trim(),
    "Local Name",
  );
  assert.equal(
    user.run("git", ["config", "--global", "--includes", "user.email"]).trim(),
    settings.userEmail,
  );
  assert.equal(readFileSync(join(repo, ".gitconfig"), "utf8"), config);
});
