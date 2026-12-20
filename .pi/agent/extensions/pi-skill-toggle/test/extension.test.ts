import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatSkillsForPrompt, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import register from "../src/index.ts";
import { readModes, saveModes } from "../src/files.ts";

async function sandbox(t) {
  const dir = await mkdtemp(join(tmpdir(), "pi-toggle-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

for (const manual of [false, true]) {
  test(`Pi-only override of manual=${manual} survives restart without touching shared skills`, async (t) => {
    const dir = await sandbox(t);
    const path = join(dir, "shared");
    const source = `---\nname: sample\ndescription: Demo\ndisable-model-invocation: ${manual}\n---\nBody`;
    await writeFile(path, source, { mode: 0o444 });
    await symlink(path, join(dir, "sample.md"));
    const before = await stat(path);
    const load = () => loadSkillsFromDir({ dir, source: "test" });
    const { skills } = load();
    assert.equal(skills.length, 1);
    let command, hook;
    function start() {
      register({
        registerCommand(name, def) {
          assert.equal(name, "toggle-skills");
          command = def.handler;
        },
        on(event, fn) {
          assert.equal(event, "before_agent_start");
          hook = fn;
        },
      });
    }
    async function toggle(end) {
      await command("", {
        mode: "tui",
        getSystemPromptOptions: load,
        ui: {
          notify(_, level) {
            assert.equal(level, "info");
          },
          custom(factory) {
            let selected;
            const screen = factory(
              { requestRender() {} },
              {},
              { matches: (key, action) => key === "\x1b" && action === "tui.select.cancel" },
              (x) => {
                selected = x;
              },
            );
            for (const key of ["s", " ", end]) screen.handleInput(key);
            return selected;
          },
        },
      });
    }
    async function advertised(input = skills) {
      const systemPromptOptions = { skills: input };
      await hook({ systemPromptOptions }, {});
      return formatSkillsForPrompt(systemPromptOptions.skills).includes("sample");
    }
    start();
    await toggle("\x1b");
    assert.equal((await readModes()).size, 0);
    await toggle("\x13");
    start();
    assert.equal(await advertised(), manual);
    assert.equal(await advertised([{ ...skills[0], filePath: path }]), manual);
    assert.equal(
      await advertised([{ ...skills[0], filePath: join(dir, "another-project") }]),
      !manual,
    );
    assert.equal(skills[0].disableModelInvocation, manual);
    assert.equal(load().skills[0].disableModelInvocation, manual);
    await toggle("\x13");
    assert.equal(await advertised(), !manual);
    assert.equal((await readModes()).size, 0);
    assert.equal(await readFile(path, "utf8"), source);
    assert.equal((await stat(path)).ctimeMs, before.ctimeMs);
  });
}

test("malformed Pi config is never overwritten", async (t) => {
  const file = join(await sandbox(t), "skill-toggle.json");
  await writeFile(file, "broken");
  await assert.rejects(saveModes(new Map([["sample", true]])));
  assert.equal(await readFile(file, "utf8"), "broken");
});
