import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { complete, resolveBrowseUrl } from "../browse.ts";
import { browseUrl, repository } from "../forge.ts";

const home = "https://github.com/team/project";
const cancel = async () => undefined;
function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "pi-gitbrowse-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "feature/fix");
  mkdirSync(join(cwd, "src"));
  writeFileSync(join(cwd, "src/a #1.ts"), "hello");
  git("add", ".");
  git(
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--no-gpg-sign",
    "-qm",
    "initial",
  );
  git("remote", "add", "origin", "git@github.com:team/project.git");
  git("update-ref", "refs/remotes/origin/feature/fix", "HEAD");
  return { cwd, git, browse: (arg = "") => resolveBrowseUrl(cwd, arg, cancel) };
}

test("branch, repo, cwd-relative paths and segmented completions", async (t) => {
  const { cwd, browse } = fixture(t);
  assert.deepEqual(await browse(), { url: `${home}/tree/feature/fix`, warnings: [] });
  assert.equal((await browse("repo"))?.url, home);
  assert.equal((await browse("src"))?.url, `${home}/tree/feature/fix/src`);
  const file = await resolveBrowseUrl(join(cwd, "src"), "a #1.ts:1-3", cancel);
  assert.equal(file?.url, `${home}/blob/feature/fix/src/a%20%231.ts#L1-L3`);
  assert.deepEqual(await complete(cwd, ""), ["repo", "src/"]);
  assert.deepEqual(await complete(cwd, "src/a"), ["src/a #1.ts"]);
  await assert.rejects(browse("src/a #1.ts:10-2"), /line range/);
  await assert.rejects(browse(".."), /outside/);
  await assert.rejects(browse("--help"), /revision/);
});

test("unpublished branches use remote HEAD for files; detached HEAD uses the commit", async (t) => {
  const { browse, git } = fixture(t);
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/feature/fix");
  git("switch", "-qc", "local");
  assert.equal((await browse())?.url, home);
  assert.equal((await browse("src"))?.url, `${home}/tree/feature/fix/src`);
  git(
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--no-gpg-sign",
    "--allow-empty",
    "-qm",
    "local",
  );
  assert.match((await browse("HEAD"))!.warnings.join(" "), /404/);
  assert.deepEqual((await browse("HEAD~1"))?.warnings, []);
  git("switch", "-q", "--detach");
  const sha = git("rev-parse", "HEAD");
  assert.equal((await browse())?.url, `${home}/commit/${sha}`);
  assert.equal((await browse("src"))?.url, `${home}/tree/${sha}/src`);
});

test("push remote wins; ambiguous remotes allow selection or cancellation", async (t) => {
  const { browse, git, cwd } = fixture(t);
  git("remote", "add", "fork", "ssh://git@codeberg.org:2222/test/fork.git");
  git("config", "branch.feature/fix.remote", "origin");
  git("config", "branch.feature/fix.pushRemote", "fork");
  assert.equal((await browse("repo"))?.url, "https://codeberg.org/test/fork");
  git("config", "--unset", "branch.feature/fix.pushRemote");
  git("config", "--unset", "branch.feature/fix.remote");
  git("remote", "rename", "origin", "source");
  assert.equal(await browse("repo"), undefined);
  assert.equal((await resolveBrowseUrl(cwd, "repo", async () => "source"))?.url, home);
});

test("web URLs omit credentials and support self-hosted forge overrides", async (t) => {
  assert.equal((await repository("https://user:pass@github.com/team/project.git?x=y")).root, home);
  const { git, browse } = fixture(t);
  git("remote", "set-url", "origin", "https://git.example.org:8080/org/repo.git");
  assert.equal((await browse())?.url, "https://git.example.org:8080/org/repo");
  git("config", "gitbrowse.forge", "forgejo");
  assert.equal(
    (await browse())?.url,
    "https://git.example.org:8080/org/repo/src/branch/feature/fix",
  );
});

test("forge-specific file links", () => {
  for (const [forge, suffix] of Object.entries({
    github: "/blob/main/a#L2-L5",
    gitlab: "/-/blob/main/a#L2-5",
    bitbucket: "/src/main/a#lines-2:5",
    "sr.ht": "/tree/main/item/a#L2-L5",
    codeberg: "/src/branch/main/a#L2-L5",
  }))
    assert.equal(
      browseUrl("", forge, { kind: "branch", ref: "main", path: "a", lines: [2, 5] }),
      suffix,
    );
});
