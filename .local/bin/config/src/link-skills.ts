// Run as the home owner after Stow. Codex skips symlinked SKILL.md files.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

export function linkSkills(repo: string, home: string, dryRun = false): void {
  const shared = join(home, ".agents/skills");
  const source = join(repo, ".agents/skills");
  const claude = join(home, ".claude/skills");
  const backup = join(home, ".dots-backup", new Date().toISOString());
  const actions: { from: string; dest: string; replace: boolean }[] = [];
  const skills = new Map<string, string>();
  const same = (a: string, b: string) => existsSync(a) && realpathSync(a) === realpathSync(b);
  if (existsSync(shared)) {
    for (const name of readdirSync(shared)) {
      const dir = join(shared, name);
      if (existsSync(join(dir, "SKILL.md"))) skills.set(name, dir);
    }
  }
  for (const name of readdirSync(source)) {
    const from = join(source, name);
    if (!existsSync(join(from, "SKILL.md"))) continue;
    skills.set(name, from);
    const dest = join(shared, name);
    const stat = lstatSync(dest, { throwIfNoEntry: false });
    if (same(dest, from)) continue;
    // Migrate only Stow trees. Never displace a separately installed skill.
    if (stat && (!stat.isDirectory() || !same(join(dest, "SKILL.md"), join(from, "SKILL.md"))))
      throw new Error("Skill conflict at " + dest);
    actions.push({ from, dest, replace: !!stat });
  }
  for (const [name, target] of skills) {
    const from = join(shared, name);
    const dest = join(claude, name);
    const stat = lstatSync(dest, { throwIfNoEntry: false });
    if (stat) {
      if (same(dest, target)) continue;
      const link = stat.isSymbolicLink() ? resolve(claude, readlinkSync(dest)) : null;
      // The shared directory may itself still be awaiting migration.
      if (link === from) continue;
      if (!link || ![shared, source, join(repo, ".claude/skills")].includes(dirname(link))) {
        throw new Error("Skill conflict at " + dest + " (independent install preserved)");
      }
    }
    actions.push({ from, dest, replace: !!stat });
  }
  // Validate both trees before changing either one.
  if (dryRun && !actions.length) console.log("Skill links are up to date");
  for (const { from, dest, replace } of actions) {
    console.log(dryRun ? "Would link" : "Linking", dest, "->", from);
    const saved = join(backup, relative(home, dest));
    if (replace) console.log(dryRun ? "Would back up to" : "Backing up to", saved);
    if (dryRun) continue;
    mkdirSync(dirname(dest), { recursive: true });
    if (replace) {
      mkdirSync(dirname(saved), { recursive: true });
      renameSync(dest, saved);
    }
    symlinkSync(from, dest);
  }
}
if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--dry-run")) throw new Error("Usage: link-skills.ts [--dry-run]");
  linkSkills(resolve(import.meta.dirname, "../../../.."), homedir(), args.includes("--dry-run"));
}
