import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { relative, resolve } from "node:path";
import { promisify } from "node:util";
import { browseUrl, repository, type Target } from "./forge.ts";

const run = promisify(execFile);
function gitAt(cwd: string) {
  return async (...args: string[]) => {
    try {
      const { stdout } = await run("git", args, {
        cwd,
        timeout: 8000,
        maxBuffer: 32 * 1024 * 1024,
      });
      return stdout.replace(/\n$/, "");
    } catch (error) {
      if (typeof (error as NodeJS.ErrnoException).code === "number") return "";
      throw error;
    }
  };
}

type Git = ReturnType<typeof gitAt>;

export async function complete(cwd: string, prefix: string) {
  const choices = new Set<string>();
  if ("repo".startsWith(prefix)) choices.add("repo");
  const dir = prefix.slice(0, prefix.lastIndexOf("/") + 1);
  const files = await gitAt(cwd)("--literal-pathspecs", "ls-files", "-z", "--", dir || ".");
  for (const file of files.split("\0")) {
    if (!file || !file.startsWith(prefix)) continue;
    const slash = file.indexOf("/", dir.length);
    choices.add(slash < 0 ? file : file.slice(0, slash + 1));
  }
  return [...choices];
}

async function selectRemote(
  git: Git,
  branch: string,
  choose: (names: string[]) => Promise<string | undefined>,
) {
  const names = (await git("remote")).split("\n").filter(Boolean);
  if (!names.length) throw new Error("This repository has no Git remotes.");
  if (names.length === 1) return names[0];
  const keys = [
    branch && `branch.${branch}.pushRemote`,
    "remote.pushDefault",
    branch && `branch.${branch}.remote`,
  ];
  for (const key of keys.filter(Boolean)) {
    const name = await git("config", "--get", key);
    if (names.includes(name)) return name;
  }
  return names.includes("origin") ? "origin" : choose(names);
}

async function parsePath(root: string, cwd: string, arg: string) {
  const match = /:(\d+)(?:-(\d+))?$/.exec(arg);
  const absolute = resolve(cwd, match ? arg.slice(0, match.index) : arg);
  const info = await stat(absolute).catch(() => undefined);
  if (!info) return;
  const path = relative(root, absolute);
  if (path === ".." || path.startsWith("../")) throw new Error("Path is outside this repository.");
  let lines: [number, number] | undefined;
  if (match) {
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (info.isDirectory() || start < 1 || end < start || !Number.isSafeInteger(end))
      throw new Error("Expected a file and a valid line range, e.g. file.ts:10-20.");
    lines = [start, end];
  }
  return { path: path && info.isDirectory() ? `${path}/` : path, lines };
}

export async function resolveBrowseUrl(
  cwd: string,
  args: string,
  choose: (names: string[]) => Promise<string | undefined>,
) {
  const git = gitAt(cwd);
  const root = await git("rev-parse", "--show-toplevel");
  if (!root) throw new Error("Not in a Git working tree.");
  const branch = await git("symbolic-ref", "-q", "--short", "HEAD");
  const remote = await selectRemote(git, branch, choose);
  if (!remote) return;
  const { root: home, forge: detected } = await repository(
    await git("remote", "get-url", "--", remote),
  );
  const arg = args.trim();
  const warnings: string[] = [];
  const forge = (await git("config", "--get", "gitbrowse.forge")) || detected;
  if (arg === "repo") return { url: home, warnings };
  if (!forge) return { url: home, warnings: ["Unknown forge; using the repository home page."] };
  const link = (target: Target) => ({ url: browseUrl(home, forge, target), warnings });
  const file = arg ? await parsePath(root, cwd, arg) : undefined;
  const refs = `refs/remotes/${remote}/`;
  if (!branch || (arg && !file)) {
    const revision = file || !arg ? "HEAD" : arg;
    const sha = await git(
      "rev-parse",
      "--verify",
      "--quiet",
      "--end-of-options",
      `${revision}^{commit}`,
    );
    if (!sha)
      throw new Error("Expected a path or Git revision, e.g. src/index.ts:10-20 or HEAD~2.");
    if (
      !(await git("for-each-ref", "--count=1", "--format=%(refname)", `--contains=${sha}`, refs))
    ) {
      warnings.push(
        `No fetched branch on ${remote} contains ${sha.slice(0, 8)}; the link may return 404.`,
      );
    }
    return file ? link({ kind: "revision", ref: sha, ...file }) : link({ kind: "commit", sha });
  }

  const exists = (name: string) =>
    git("rev-parse", "--verify", "--quiet", "--end-of-options", refs + name);
  if (await exists(branch)) return link({ kind: "branch", ref: branch, ...file });
  warnings.push(`No fetched branch ${remote}/${branch}.`);
  if (file) {
    const head = await git("symbolic-ref", "-q", refs + "HEAD");
    const candidates = head.startsWith(refs) ? [head.slice(refs.length)] : ["main", "master"];
    for (const ref of candidates) {
      if (await exists(ref)) {
        warnings.push(`Using ${remote}/${ref} instead.`);
        return link({ kind: "branch", ref, ...file });
      }
    }
  }
  warnings.push("Using the repository home page.");
  return link({ kind: "repo" });
}
