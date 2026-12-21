// Run as the home owner after Stow. Codex skips symlinked SKILL.md files.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function linkSkills(repo: string, home: string): void {
  const shared = join(home, ".agents/skills");
  const source = join(repo, ".agents/skills");
  mkdirSync(shared, { recursive: true });
  const backup = join(home, ".dots-backup", new Date().toISOString(), ".agents/skills");
  for (const name of readdirSync(source)) {
    const from = join(source, name);
    if (!existsSync(join(from, "SKILL.md"))) continue;
    const dest = join(shared, name);
    const stat = lstatSync(dest, { throwIfNoEntry: false });
    if (stat) {
      if (existsSync(dest) && realpathSync(dest) === realpathSync(from)) continue;
      // Migrate only Stow trees. Never displace a separately installed skill.
      const entry = join(dest, "SKILL.md");
      if (
        !stat.isDirectory() ||
        !existsSync(entry) ||
        realpathSync(entry) !== realpathSync(join(from, "SKILL.md"))
      )
        throw new Error("Skill conflict at " + dest);
      mkdirSync(backup, { recursive: true });
      renameSync(dest, join(backup, name));
      console.log("Saved previous skill links in", join(backup, name));
    }
    symlinkSync(from, dest);
  }
  const claude = join(home, ".claude/skills");
  mkdirSync(claude, { recursive: true });
  for (const name of readdirSync(shared)) {
    const dir = join(shared, name);
    const dest = join(claude, name);
    if (existsSync(join(dir, "SKILL.md")) && !lstatSync(dest, { throwIfNoEntry: false }))
      symlinkSync(dir, dest);
  }
}
if (import.meta.main) linkSkills(resolve(import.meta.dirname, "../../../.."), homedir());
