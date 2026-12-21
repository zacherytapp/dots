import assert from "node:assert/strict";
import {
  mkdirSync,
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
