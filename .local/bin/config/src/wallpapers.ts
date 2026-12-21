// The tree at f0af61687 doubles as a path and content manifest. Keep that
// revision reachable until an independent asset archive has been verified.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { repoDir } from "./lib/context.ts";

const tree = "3f1fc6082075a4701df49c90695f330680472322";
function git(...args: string[]) {
  return execFileSync("git", args, {
    cwd: repoDir,
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
  });
}

function verify(bytes: Buffer, oid: string, name: string) {
  const actual = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  if (actual !== oid) throw new Error(`Content mismatch: ${name}. Nothing will be overwritten.`);
}

export function exportWalls(
  root: string,
  apply: boolean,
  manifest: string,
  blob: (oid: string) => Buffer,
) {
  const missing = new Map<string, string>();
  let total = 0;
  for (const line of manifest.split("\0").filter(Boolean)) {
    const match = /^100644 blob ([a-f0-9]{40})\t(.+)$/u.exec(line);
    if (!match) throw new Error("Unexpected wallpaper tree entry");
    const [, oid, name] = match;
    const parts = name.split("/");
    if (parts.some((p) => !p || p === "." || p === "..")) throw new Error("Invalid asset path");
    let dir = root;
    for (const part of [".", ...parts.slice(0, -1)]) {
      dir = join(dir, part);
      const stat = lstatSync(dir, { throwIfNoEntry: false });
      if (stat && !stat.isDirectory()) throw new Error(`Expected a directory: ${dir}`);
    }
    const path = join(root, name);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) missing.set(path, oid);
    else if (!stat.isFile()) throw new Error(`Expected a regular file: ${path}`);
    else verify(readFileSync(path), oid, name);
    total++;
  }
  if (apply)
    for (const [path, oid] of missing) {
      const bytes = blob(oid);
      verify(bytes, oid, path);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes, { flag: "wx" });
      verify(readFileSync(path), oid, path);
    }
  return { total, missing: missing.size };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--apply"))
    throw new Error("usage: node src/wallpapers.ts [--apply]");
  const apply = args.length === 1;
  const result = exportWalls(
    join(homedir(), "Pictures/walls"),
    apply,
    git("ls-tree", "-rz", tree).toString(),
    (oid) => git("cat-file", "blob", oid),
  );
  console.log(
    `${result.total} wallpapers, ${result.missing} ${apply ? "copied" : "would be copied"}`,
  );
}
