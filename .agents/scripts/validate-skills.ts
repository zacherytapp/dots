#!/usr/bin/env node
// Validates .agents/skills and the Claude-only skill dirs in .claude/skills: metadata, line and
// character budgets, lines duplicated across skills, links and anchors, skill and hook
// references, the vendored-skill lock and the local inventory in AGENTS.md.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// The .agents directory, wherever the script is run from (repo root or ~/.agents)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skillsRoot = path.join(root, "skills");
const failures: string[] = [];
const fail = (message: string) => failures.push(message);
const lock = JSON.parse(fs.readFileSync(path.join(root, ".skill-lock.json"), "utf8")) as {
  skills?: Record<string, unknown>;
};
const locked = new Set(Object.keys(lock.skills ?? {}));

const skillNames = fs
  .readdirSync(skillsRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
// Skills the machine installer adds from upstream (plugins or `npx skills`, see
// installAgentSkills in .local/bin/config/src/steps/agents.ts) that local skills may name
const upstream = [
  "code-review",
  "implement-spec",
  "codebase-design",
  "tdd",
  "to-tickets",
  "to-spec",
  "implement",
  "grilling",
  "pr",
];
const installed = new Set([...skillNames, ...upstream]);
// Host skill links; absent when run from ~/.agents
const hostSkills = path.resolve(root, "..", ".claude", "skills");
// Claude-only skills live as real directories beside the links
const claudeOnly = fs.existsSync(hostSkills)
  ? fs
      .readdirSync(hostSkills, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
  : [];
const skills = [
  ...skillNames.map((name) => ({
    name,
    dir: path.join(skillsRoot, name),
    label: `skills/${name}`,
  })),
  ...claudeOnly.map((name) => ({
    name,
    dir: path.join(hostSkills, name),
    label: `.claude/skills/${name}`,
  })),
];
const ownerOf = (file: string) => skills.find((skill) => file.startsWith(skill.dir + path.sep));
// Character budgets keep skills lean: SKILL.md (raised per skill with a `char-budget: <n>`
// frontmatter line) and all Markdown in a skill's folder
const SKILL_BUDGET = 6500;
const MAX_LINES = 200;
const FOLDER_BUDGET = 13000;
// Lines at least this long that appear verbatim in two local skills are one rule with two owners
const DUPLICATE_MIN = 40;
// Skills only the user can start (Claude Code hides them from the model's Skill tool)
const manualOnly = new Set<string>();
const installedHooks = new Set(
  fs
    .readdirSync(path.join(root, "hooks"), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name.replace(/\.(?:md|sh|json)$/, "")),
);

function markdownFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...markdownFiles(fullPath));
    else if (entry.name.endsWith(".md")) files.push(fullPath);
  }
  return files;
}

function contentOutsideFences(content: string): string {
  let fenced = false;
  return content
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return "";
      }
      return fenced ? "" : line;
    })
    .join("\n");
}

function headingAnchors(content: string): Set<string> {
  const anchors = new Set<string>();
  const counts = new Map<string, number>();
  for (const line of contentOutsideFences(content).split("\n")) {
    const explicit = [
      ...line.matchAll(/<(?:a|[a-z][a-z0-9-]*)\s+(?:[^>]*\s)?(?:id|name)=["']([^"']+)["']/gi),
    ];
    for (const match of explicit) if (match[1]) anchors.add(match[1]);

    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/)?.[1];
    if (!heading) continue;
    const base = heading
      .replace(/<[^>]+>/g, "")
      .replace(/[`*_~]/g, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .trim()
      .replace(/\s/g, "-");
    if (!base) continue;
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    anchors.add(count ? `${base}-${count}` : base);
  }
  return anchors;
}

function referencedSkillNames(content: string): Set<string> {
  const names = new Set<string>();
  const prose = contentOutsideFences(content).replace(/<!--[\s\S]*?-->/g, "");
  const patterns = [
    /`([a-z][a-z0-9-]+)`\s+(?:skill|subagent)\b/g,
    /\b([a-z][a-z0-9]*-[a-z0-9-]+)\s+(?:skill|subagent)(?:\s+integration)?\b/g,
    /\b(?:run|use|invoke|follow|with)\s+(?:an?\s+|the\s+)?`?\/([a-z][a-z0-9-]+)`?/gi,
  ];
  for (const pattern of patterns) {
    for (const match of prose.matchAll(pattern)) if (match[1]) names.add(match[1]);
  }
  return names;
}

for (const { name: skillName, dir: skillDir, label } of skills) {
  const skillFile = path.join(skillDir, "SKILL.md");
  if (!fs.existsSync(skillFile)) {
    fail(`${label}: missing SKILL.md`);
    continue;
  }

  const content = fs.readFileSync(skillFile, "utf8");
  const lines = content.replace(/\n$/, "").split("\n");
  if (!locked.has(skillName) && lines.length > MAX_LINES) {
    fail(`${label}/SKILL.md: ${lines.length} lines (maximum ${MAX_LINES})`);
  }

  const frontmatter = content.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!frontmatter) {
    fail(`${label}/SKILL.md: missing frontmatter`);
  } else {
    const name = frontmatter[1].match(/^name:\s*["']?([^\n"']+)["']?\s*$/m)?.[1];
    const description = frontmatter[1].match(/^description:\s*(.+)$/m)?.[1] ?? "";
    if (/^disable-model-invocation:\s*true\s*$/m.test(frontmatter[1])) manualOnly.add(skillName);
    if (name !== skillName) fail(`${label}/SKILL.md: frontmatter name is ${name ?? "missing"}`);
    // A manual-only skill's description is never used to pick it, so it needs no trigger
    if (
      !locked.has(skillName) &&
      !manualOnly.has(skillName) &&
      !/^[^.]+\. Use when\b/.test(description)
    ) {
      fail(
        `${label}/SKILL.md: description must state a capability, then a sentence beginning "Use when"`,
      );
    }
    const budget = Number(
      frontmatter[1].match(/^\s*char-budget:\s*(\d+)\s*$/m)?.[1] ?? SKILL_BUDGET,
    );
    if (!locked.has(skillName) && content.length > budget) {
      fail(`${label}/SKILL.md: ${content.length} characters (budget ${budget})`);
    }
    if (!locked.has(skillName) && description.length > 1024) {
      fail(`${label}/SKILL.md: description exceeds 1024 characters`);
    }
  }
  const folderSize = markdownFiles(skillDir).reduce(
    (total, file) => total + fs.readFileSync(file, "utf8").length,
    0,
  );
  if (!locked.has(skillName) && folderSize > FOLDER_BUDGET) {
    fail(`${label}: ${folderSize} characters of Markdown (budget ${FOLDER_BUDGET})`);
  }
}

const markdown = [
  ...markdownFiles(skillsRoot),
  ...claudeOnly.flatMap((name) => markdownFiles(path.join(hostSkills, name))),
];
const lineOwners = new Map<string, Set<string>>();
const localText: string[] = [];
const anchorCache = new Map<string, Set<string>>();
for (const file of markdown) {
  const relativeFile = path.relative(root, file);
  const rawContent = fs.readFileSync(file, "utf8");
  const content = contentOutsideFences(rawContent);
  // Vendored skills keep upstream prose, so only local skills get the dependency checks below
  const owner = ownerOf(file);
  const vendored = locked.has(owner?.name ?? "");
  // Inline code holds example syntax like `[the mock](mock.html)`, not real links
  const linkable = content.replace(/`[^`\n]+`/g, "");
  const linkPattern = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const match of linkable.matchAll(linkPattern)) {
    const target = match[1].replace(/^<|>$/g, "");
    if (/^[a-z]+:/i.test(target)) continue;
    const hashIndex = target.indexOf("#");
    const pathname = decodeURIComponent(hashIndex >= 0 ? target.slice(0, hashIndex) : target);
    const fragment = hashIndex >= 0 ? decodeURIComponent(target.slice(hashIndex + 1)) : "";
    const targetFile = pathname ? path.resolve(path.dirname(file), pathname) : file;
    if (!fs.existsSync(targetFile)) {
      fail(`${relativeFile}: broken relative link ${target}`);
      continue;
    }
    if (fragment && targetFile.endsWith(".md")) {
      const anchors =
        anchorCache.get(targetFile) ?? headingAnchors(fs.readFileSync(targetFile, "utf8"));
      anchorCache.set(targetFile, anchors);
      if (!anchors.has(fragment)) fail(`${relativeFile}: broken Markdown anchor ${target}`);
    }
  }

  if (!vendored) {
    localText.push(rawContent);
    const body = content.replace(/^---\n[\s\S]*?\n---\n/, "");
    for (const raw of body.split("\n")) {
      const line = raw.trim().replace(/\s+/g, " ");
      if (line.length < DUPLICATE_MIN || /^[|:\- ]+$/.test(line)) continue;
      const owners = lineOwners.get(line) ?? new Set<string>();
      owners.add(owner?.label ?? relativeFile);
      lineOwners.set(line, owners);
    }
    for (const dependency of referencedSkillNames(rawContent)) {
      if (!installed.has(dependency))
        fail(`${relativeFile}: references absent skill ${dependency}`);
    }

    const prose = content.replace(/<!--[\s\S]*?-->/g, "");
    // A skill that builds on a manual-only skill must link its SKILL.md for the agent to read
    const invocation =
      /\b(?:load|invoke|run|use|follow|extend|delegate)\b[^.\n]{0,40}?`([a-z][a-z0-9-]+)`/gi;
    for (const match of prose.matchAll(invocation)) {
      if (match[1] && manualOnly.has(match[1])) {
        fail(
          `${relativeFile}: tells the agent to invoke manual-only skill ${match[1]}; link [${match[1]}](../${match[1]}/SKILL.md) and have it read the file`,
        );
      }
    }
    for (const hook of prose.matchAll(/\b([a-z][a-z0-9]*-[a-z0-9-]+) hook\b/g)) {
      if (!installedHooks.has(hook[1]) && !installedHooks.has(`${hook[1]}-hook`)) {
        fail(`${relativeFile}: references absent hook ${hook[1]}`);
      }
    }
  }

  const unsupportedBasePatterns = [
    /\borigin\/main\b/,
    /\bmain\.\.\.?HEAD\b/,
    /\bdiff against `?main`?\b/i,
    /\bPR to `main`\b/,
    /\bmerged to `main`\b/,
  ];
  for (const pattern of unsupportedBasePatterns) {
    if (pattern.test(rawContent)) {
      fail(`${relativeFile}: hard-codes a reusable default branch; resolve the actual base`);
      break;
    }
  }
}

for (const [line, owners] of lineOwners) {
  if (owners.size > 1) {
    fail(
      `duplicated in ${[...owners].join(", ")}: "${line.slice(0, 80)}"; keep one owner and link it`,
    );
  }
}

// Every upstream entry must be one a local skill actually builds on
const local = localText.join("\n");
for (const name of upstream) {
  const used = new RegExp(
    `\`${name}\`|skills/${name}/|\\b${name} skill|mattpocock-skills:${name}\\b`,
  );
  if (!used.test(local)) fail(`upstream skill ${name} is referenced by no local skill; drop it`);
}

for (const skillName of locked) {
  if (!installed.has(skillName))
    fail(`.skill-lock.json: receipt references absent skill ${skillName}`);
}

// Host skill links (.claude/skills) must not dangle
if (fs.existsSync(hostSkills)) {
  for (const entry of fs.readdirSync(hostSkills, { withFileTypes: true })) {
    if (entry.isSymbolicLink() && !fs.existsSync(path.join(hostSkills, entry.name, "SKILL.md"))) {
      fail(`.claude/skills/${entry.name}: dangling or non-skill symlink`);
    }
  }
  // Claude Code doesn't read ~/.agents/skills, so every skill, vendored or local, needs a link
  for (const name of skillNames) {
    if (!fs.existsSync(path.join(hostSkills, name))) {
      fail(`.claude/skills/${name}: missing link (ln -s ../../.agents/skills/${name})`);
    }
  }
}

// Pi loads ~/.agents/skills itself; links in its own skill dir load them twice
const piSkills = path.resolve(root, "..", ".pi", "agent", "skills");
if (fs.existsSync(piSkills)) {
  for (const name of fs.readdirSync(piSkills)) {
    if (installed.has(name)) fail(`.pi/agent/skills/${name}: duplicates ~/.agents/skills/${name}`);
  }
}

// Vendored skills must be exactly the ones .prettierignore (shared by markdownlint) skips;
// absent when run from ~/.agents
const prettierIgnore = path.resolve(root, "..", ".prettierignore");
if (fs.existsSync(prettierIgnore)) {
  const ignored = [
    ...fs.readFileSync(prettierIgnore, "utf8").matchAll(/^\.agents\/skills\/([^/\s]+)\/$/gm),
  ]
    .map((match) => match[1])
    .sort();
  const expected = [...locked].sort();
  if (JSON.stringify(ignored) !== JSON.stringify(expected)) {
    fail(`.prettierignore: vendored skill list drift (expected: ${expected.join(", ")})`);
  }
}

const expectedLocal = skillNames.filter((name) => !locked.has(name));
const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
const inventory = agents.split("## Local custom skills\n", 2)[1] ?? "";
const documentedLocal = [...inventory.matchAll(/^- `([^`]+)`/gm)].map((match) => match[1]).sort();
if (JSON.stringify(documentedLocal) !== JSON.stringify(expectedLocal)) {
  fail(`AGENTS.md: local skill inventory drift (expected: ${expectedLocal.join(", ")})`);
}

if (failures.length) {
  for (const failure of failures) console.error(`ERROR: ${failure}`);
  process.exit(1);
}
console.log(`validated ${skills.length} skills`);
