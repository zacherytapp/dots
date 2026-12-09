import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  antigravityMcpServers,
  antigravitySkillPlan,
  antigravitySkillsDir,
  browserMcpServers,
  claudeMcpServers,
  mergedAntigravityMcpConfig,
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

test("antigravitySkillPlan links every live skill and drops dead links, not real dirs", () => {
  const home = mkdtempSync(join(tmpdir(), "agents-test-"));
  try {
    const skill = (dir: string) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), "");
    };
    const agents = join(home, ".agents", "skills");
    const claude = join(home, ".claude", "skills");
    const dest = antigravitySkillsDir(home);
    skill(join(agents, "tdd"));
    skill(join(agents, "file-pr"));
    skill(join(claude, "clean-disk"));
    skill(join(claude, "file-pr")); // the same skill through ~/.claude/skills: ~/.agents wins
    mkdirSync(join(agents, "to-spec")); // stow leftover without a SKILL.md
    skill(join(dest, "own-skill")); // made in Antigravity
    symlinkSync(join(agents, "tdd"), join(dest, "tdd")); // already linked
    symlinkSync(join(home, "gone"), join(dest, "old"));
    assert.deepEqual(antigravitySkillPlan(home), {
      link: [
        { name: "file-pr", target: join(agents, "file-pr") },
        { name: "clean-disk", target: join(claude, "clean-disk") },
      ],
      remove: ["old"],
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("antigravityMcpServers has Claude's and the browser servers, stdio with absolute paths", () => {
  const servers = antigravityMcpServers("/h");
  const expected = [
    ...Object.keys(claudeMcpServers("/h")),
    ...Object.keys(browserMcpServers("/h")),
  ];
  assert.deepEqual(Object.keys(servers).sort(), expected.sort());
  for (const def of Object.values(servers)) {
    const { command } = def as { command?: string };
    assert.ok(command?.startsWith("/h/"), String(command));
    assert.ok(!("url" in def) && !("type" in def));
  }
});

test("mergedAntigravityMcpConfig keeps other servers and is null when current", () => {
  const ours = antigravityMcpServers("/h");
  const fromEmpty = mergedAntigravityMcpConfig("", "/h");
  assert.deepEqual(JSON.parse(fromEmpty ?? ""), { mcpServers: ours });
  assert.equal(mergedAntigravityMcpConfig(fromEmpty, "/h"), null);
  const mine = JSON.stringify({ mcpServers: { mine: { command: "x" }, github: { url: "u" } } });
  assert.deepEqual(JSON.parse(mergedAntigravityMcpConfig(mine, "/h") ?? ""), {
    mcpServers: { mine: { command: "x" }, ...ours },
  });
  assert.throws(() => mergedAntigravityMcpConfig("not json", "/h"));
});
