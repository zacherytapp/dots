import assert from "node:assert/strict";
import {
  mkdirSync,
  existsSync,
  readlinkSync,
  globSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  lstatSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { linkSkills } from "../link-skills.ts";

test("skill links migrate Stow files, preserve separate installs and survive reruns", (t) => {
  const root = mkdtempSync(join(tmpdir(), "dots-skills-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const repo = join(root, "repo");
  const from = join(repo, ".agents/skills");
  const shared = join(home, ".agents/skills");
  function skill(dir: string) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "example");
  }
  skill(join(from, "old"));
  skill(join(from, "new"));
  skill(join(shared, "external"));
  mkdirSync(join(shared, "old"));
  symlinkSync(join(from, "old/SKILL.md"), join(shared, "old/SKILL.md"));
  linkSkills(repo, home);
  linkSkills(repo, home);
  for (const name of ["old", "new"]) {
    assert.equal(realpathSync(join(shared, name)), join(from, name));
    assert.ok(lstatSync(join(shared, name, "SKILL.md")).isFile());
  }
  assert.equal(realpathSync(join(home, ".claude/skills/external")), join(shared, "external"));
  skill(join(from, "external"));
  assert.throws(() => linkSkills(repo, home), /Skill conflict/);
  assert.ok(lstatSync(join(shared, "external")).isDirectory());
});

test("Claude repairs managed links only, after a read-only preflight", (t) => {
  const root = mkdtempSync(join(tmpdir(), "dots-claude-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home"),
    repo = join(root, "repo");
  const shared = join(home, ".agents/skills"),
    claude = join(home, ".claude/skills");
  mkdirSync(claude, { recursive: true });
  for (const name of ["old", "wrong", "good"]) {
    const dir = join(repo, ".agents/skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "example");
  }
  symlinkSync("../../.agents/skills/gone", join(claude, "old"));
  symlinkSync(join(repo, ".agents/skills/good"), join(claude, "wrong"));
  linkSkills(repo, home, true);
  assert.ok(!existsSync(shared));
  assert.equal(readlinkSync(join(claude, "old")), "../../.agents/skills/gone");
  linkSkills(repo, home);
  linkSkills(repo, home);
  for (const name of ["old", "wrong", "good"])
    assert.equal(realpathSync(join(claude, name)), join(repo, ".agents/skills", name));
  assert.equal(globSync(join(home, ".dots-backup/*/.claude/skills/*")).length, 2);
  mkdirSync(join(shared, "external"));
  writeFileSync(join(shared, "external/SKILL.md"), "example");
  symlinkSync(join(root, "independent"), join(claude, "external"));
  assert.throws(() => linkSkills(repo, home), /independent install preserved/);
  assert.equal(readlinkSync(join(claude, "external")), join(root, "independent"));
});
