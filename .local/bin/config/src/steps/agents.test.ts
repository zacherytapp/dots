import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  claudeMcpServers,
  missingClaudeMcpServers,
  missingSkills,
  pluginSkillNames,
} from "./agents.ts";

test("missingClaudeMcpServers lists the servers ~/.claude.json lacks", () => {
  const all = Object.keys(claudeMcpServers("/h"));
  assert.deepEqual(missingClaudeMcpServers(null, "/h"), all);
  assert.deepEqual(missingClaudeMcpServers("not json", "/h"), all);
  const some = JSON.stringify({ mcpServers: { github: {}, forgejo: {} } });
  assert.deepEqual(
    missingClaudeMcpServers(some, "/h"),
    all.filter((n) => n !== "github" && n !== "forgejo"),
  );
});

test("pluginSkillNames takes the skill directory names from the manifest", () => {
  const manifest = JSON.stringify({
    skills: ["./skills/engineering/tdd", "./skills/productivity/grill-me"],
  });
  assert.deepEqual(pluginSkillNames(manifest), ["tdd", "grill-me"]);
  assert.throws(() => pluginSkillNames("{}"));
});

test("missingSkills skips the repo's own skills and earlier installs, not dead links", () => {
  const root = mkdtempSync(join(tmpdir(), "agents-test-"));
  try {
    const repo = join(root, "repo");
    const home = join(root, "home");
    const skill = (dir: string) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), "");
    };
    skill(join(repo, ".agents", "skills", "to-spec"));
    skill(join(home, ".agents", "skills", "tdd"));
    // a stow leftover: the directory remains but SKILL.md points at a deleted repo file
    mkdirSync(join(home, ".agents", "skills", "grilling"), { recursive: true });
    symlinkSync(
      join(repo, "gone", "SKILL.md"),
      join(home, ".agents", "skills", "grilling", "SKILL.md"),
    );
    assert.deepEqual(missingSkills(["to-spec", "tdd", "grill-me", "grilling"], repo, home), [
      "grill-me",
      "grilling",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
