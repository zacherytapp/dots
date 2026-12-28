#!/usr/bin/env node
// Deletes installed dependencies and Xcode build data from idle worktrees. The worktrees, their
// commits and every other file stay. Run daily by launchd on Naamah. Use --dry-run to preview.
//
// A worktree is idle when no process uses it and nothing in it changed for WORKTREE_IDLE_HOURS
// (default 24). If that can't be established, it is left alone.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync, statfsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const dryRun = process.argv.includes("--dry-run");
const idleHours = Number(process.env.WORKTREE_IDLE_HOURS ?? 24);
if (!(idleHours >= 1)) throw new Error("WORKTREE_IDLE_HOURS must be a number of at least 1");

const home = realpathSync(homedir());
const roots = [join(home, ".t3/worktrees"), join(home, ".worktrees")];

const subdirectories = (path: string) =>
  existsSync(path)
    ? readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(path, entry.name))
    : [];

const git = (worktree: string, ...args: string[]) =>
  execFileSync("git", ["--no-optional-locks", "-C", worktree, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

/** Open files and command lines of every process this user can see. */
function processUse(): string {
  // lsof exits 1 on harmless warnings, so check that it saw this very process instead.
  const { stdout } = spawnSync("lsof", ["-w", "-n", "-P", "-F", "pn"], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });
  if (!stdout?.split("\n").includes(`p${process.pid}`)) throw new Error("lsof gave no usable list");
  const commands = execFileSync("ps", ["axww", "-o", "command="], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout + commands;
}

/** Latest change. Skips the git index, which T3 Code's status checks keep touching. */
function lastChange(worktree: string): number {
  const gitDir = git(worktree, "rev-parse", "--absolute-git-dir").trim();
  const changed = git(worktree, "status", "--porcelain", "-z", "--no-renames", "-uall")
    .split("\0")
    .filter(Boolean)
    .map((line) => join(worktree, line.slice(3)));
  const paths = [
    worktree,
    join(worktree, ".tmp"),
    join(worktree, "node_modules"),
    join(gitDir, "HEAD"),
    join(gitDir, "logs/HEAD"),
    ...changed,
  ];
  return Math.max(...paths.map((path) => lstatSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0));
}

/** Rebuildable directories that git ignores and tracks nothing in. */
function targets(worktree: string): string[] {
  const found = [".tmp/derived", ".tmp/ios/derived"]
    .map((path) => join(worktree, path))
    .filter((path) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory());
  const walk = (directory: string, depth: number) => {
    for (const path of subdirectories(directory)) {
      const name = path.slice(directory.length + 1);
      if (name === "node_modules") found.push(path);
      else if (name === "Pods" && existsSync(join(directory, "Podfile.lock"))) found.push(path);
      else if (depth > 1 && name !== ".git" && name !== ".tmp") walk(path, depth - 1);
    }
  };
  walk(worktree, 5);
  return found.filter(
    (path) =>
      spawnSync("git", ["-C", worktree, "check-ignore", "-q", path]).status === 0 &&
      git(worktree, "ls-files", "--", path) === "",
  );
}

const freeGb = () => {
  const { bavail, bsize } = statfsSync(home);
  return ((bavail * bsize) / 1024 ** 3).toFixed(1);
};

console.log(`${new Date().toISOString()} start${dryRun ? " (dry run)" : ""}, ${freeGb()} GiB free`);
for (const worktree of roots.flatMap(subdirectories).flatMap(subdirectories)) {
  const report = (text: string) => console.log(`  ${worktree.slice(home.length + 1)}: ${text}`);
  try {
    // Without its own .git, git would answer for a parent repository.
    if (!existsSync(join(worktree, ".git"))) {
      report("skipped, not a git worktree");
      continue;
    }
    const hours = (Date.now() - lastChange(worktree)) / 3_600_000;
    if (hours < idleHours) {
      report(`kept, changed ${hours.toFixed(1)} hours ago`);
      continue;
    }
    const paths = targets(worktree);
    if (paths.length === 0) {
      report("nothing to delete");
      continue;
    }
    // Checked last, right before deleting, so a session that just started is seen.
    if (processUse().includes(worktree)) {
      report("kept, in use");
      continue;
    }
    if (!dryRun) for (const path of paths) rmSync(path, { recursive: true, force: true });
    const names = paths.map((path) => path.slice(worktree.length + 1)).join(", ");
    report(`${dryRun ? "would delete" : "deleted"} ${names}`);
  } catch (error) {
    process.exitCode = 1;
    report(`left alone, ${error instanceof Error ? error.message.trim() : error}`);
  }
}
console.log(`${new Date().toISOString()} done, ${freeGb()} GiB free`);
