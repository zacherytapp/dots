// Shared by the PR skill scripts: resolves the base remote's host (GitHub through gh, Forgejo
// through tea or gt-reviewer), runs its CLI and loads the facts about a PR that the scripts need.

import { spawnSync } from "node:child_process";

export type Result = { code: number; stdout: string; stderr: string };
export type Run = (cmd: string, args: string[], input?: string) => Result;

export const run: Run = (cmd, args, input) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", input });
  return {
    code: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr || r.error?.message || "",
  };
};

/** Exit codes: 1 failure, 2 usage, 4 no CLI login for the host, 6 the PR head moved */
export class ExitError extends Error {
  readonly code: number;
  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

export type Repo = {
  kind: "github" | "forgejo";
  reviewer?: boolean;
  host: string;
  owner: string;
  name: string;
};

/** Host, owner and name from an SSH, scp-like or HTTPS remote URL */
export function parseRemoteUrl(url: string): Omit<Repo, "kind" | "reviewer"> {
  const match = url
    .trim()
    .match(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/i);
  const parts = match?.[2].split("/") ?? [];
  if (
    !match ||
    parts.length !== 2 ||
    parts.some((part) => part === ".." || part === "." || !/^[a-z0-9_.-]+$/i.test(part))
  )
    throw new ExitError("can't parse remote URL", 2);
  return { host: match[1], owner: parts[0], name: parts[1] };
}

/** The base remote: the one named, else upstream, else origin, else the only remote */
export function resolveRepo(remote: string | undefined, exec: Run = run): Repo {
  const remotes = exec("git", ["remote"]).stdout.split("\n").filter(Boolean);
  const name =
    remote ??
    ["upstream", "origin"].find((r) => remotes.includes(r)) ??
    (remotes.length === 1 ? remotes[0] : undefined);
  if (!name) throw new ExitError("can't tell the base remote; pass --remote <name>", 2);
  const url = exec("git", ["remote", "get-url", name]);
  if (url.code !== 0) throw new ExitError(`no git remote named ${name}`, 2);
  const repo = parseRemoteUrl(url.stdout);
  if (repo.host === "forgejo.abyssus.me") {
    const target: Repo = { kind: "forgejo", ...repo };
    login(target, exec);
    return target;
  }
  if (repo.host !== "github.com") throw new ExitError("unconfigured host, use its MCP server", 4);
  if (exec("gh", ["auth", "status", "--hostname", repo.host]).code !== 0)
    throw new ExitError("gh is not logged in, use the GitHub MCP server", 4);
  return { kind: "github", ...repo };
}

/** Runs the host's CLI scoped to the repository; `allow` lists exit codes that still carry output */
export function cliText(
  repo: Repo,
  args: string[],
  exec: Run = run,
  input?: string,
  allow: number[] = [],
): string {
  const scoped = repo.kind === "github" ? githubScope(repo, args) : forgejoScope(repo, args);
  const cmd = repo.kind === "github" ? "gh" : repo.reviewer ? "gt-reviewer" : "tea";
  const r = exec(cmd, scoped, input);
  if (r.code !== 0 && !allow.includes(r.code))
    throw new ExitError(`${cmd} ${args.slice(0, 2).join(" ")}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout;
}

/** cliText, parsing the JSON output */
export function cli<T>(
  repo: Repo,
  args: string[],
  exec: Run = run,
  input?: string,
  allow: number[] = [],
): T {
  const out = cliText(repo, args, exec, input, allow);
  return (out.trim() ? JSON.parse(out) : null) as T;
}

// `gh api` takes a hostname and full paths; every other command takes the repository
function githubScope(repo: Repo, args: string[]): string[] {
  if (args[0] === "api") return ["api", "--hostname", repo.host, ...args.slice(1)];
  return [...args, "-R", `${repo.host}/${repo.owner}/${repo.name}`];
}

function forgejoScope(repo: Repo, args: string[]): string[] {
  if (args[0] === "api") return [...args, "--host", `https://${repo.host}`];
  return [...args, "-R", `${repo.host}/${repo.owner}/${repo.name}`];
}

export type Pr = { number: number; author: string; headSha: string };

/** The PR named by number, URL or head branch, else the current branch's */
export function loadPr(repo: Repo, pr: string | undefined, exec: Run = run): Pr {
  let ref = pr ?? exec("git", ["branch", "--show-current"]).stdout.trim();
  if (!ref) throw new ExitError("detached HEAD; name the PR", 2);
  // A CLI can interpret a URL as a new target even when -R is present.
  const prefix = `https://${repo.host}/${repo.owner}/${repo.name}/${repo.kind === "github" ? "pull" : "pulls"}/`;
  if (ref.startsWith(prefix) && /^\d+$/.test(ref.slice(prefix.length)))
    ref = ref.slice(prefix.length);
  if (
    ref.startsWith("-") ||
    ref.includes("://") ||
    ref.startsWith("//") ||
    (ref.includes("#") && !/^#\d+$/.test(ref))
  )
    throw new ExitError("invalid or cross-repository PR reference", 2);
  if (repo.kind === "github") {
    const view = cli<{ number: number; author: { login: string }; headRefOid: string }>(
      repo,
      ["pr", "view", ref, "--json", "number,author,headRefOid"],
      exec,
    );
    return { number: view.number, author: view.author.login, headSha: view.headRefOid };
  }
  const view = cli<{ number: number; author: string; head_sha: string }>(
    repo,
    ["pr", "view", ref, "--json", "number,author,head_sha"],
    exec,
  );
  return { number: view.number, author: view.author, headSha: view.head_sha };
}

export function login(repo: Repo, exec: Run = run): string {
  if (repo.kind === "github") return cli<{ login: string }>(repo, ["api", "user"], exec).login;
  const expected = repo.reviewer ? "agent_reviewer" : "zakk";
  try {
    if (cli<{ login: string }>(repo, ["api", "user"], exec).login === expected) return expected;
  } catch {
    // An invalid response must also stop the operation without printing account data.
  }
  throw new ExitError(`could not verify Forgejo identity ${expected}`, 4);
}

/** `--name value` options and positional arguments */
export function parseArgs(argv: string[]): { positional: string[]; options: Map<string, string> } {
  const positional: string[] = [];
  const options = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) positional.push(arg);
    else if (argv[i + 1] === undefined) throw new ExitError(`${arg} needs a value`, 2);
    else options.set(arg.slice(2), argv[++i]);
  }
  return { positional, options };
}

/** Runs a script's main, printing its output and mapping ExitError to the exit code */
export function runMain(main: (argv: string[]) => string): void {
  try {
    const out = main(process.argv.slice(2));
    if (out) console.log(out);
  } catch (error) {
    if (!(error instanceof ExitError)) throw error;
    console.error(error.message);
    process.exitCode = error.code;
  }
}
