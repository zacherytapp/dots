#!/usr/bin/env node
// Lists a PR's open review threads and failing checks, and replies to and resolves a thread,
// on GitHub (gh) or Forgejo (tea).

import fs from "node:fs";
import {
  type Repo,
  type Run,
  ExitError,
  cli,
  cliText,
  loadPr,
  parseArgs,
  resolveRepo,
  run,
  runMain,
} from "../../review-code/scripts/host.ts";

const USAGE = `usage:
  feedback.ts list [<pr>] [--remote <name>]
  feedback.ts reply <thread> --body-file <file> [<pr>] [--remote <name>]`;

// gh and tea exit 1 when a check failed and 8 while checks are pending, still printing them
const CHECK_EXITS = [1, 8];

const THREADS = `query($owner: String!, $repo: String!, $n: Int!) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $n) {
    reviewThreads(first: 100) { nodes { id isResolved path line originalLine
      comments(first: 1) { nodes { databaseId author { login } body } } } } } } }`;

const RESOLVE = `mutation($id: ID!) { resolveReviewThread(input: {threadId: $id}) { thread { isResolved } } }`;

export type Thread = {
  id: string;
  path: string;
  line: number | null;
  author: string;
  body: string;
};

const excerpt = (body: string) => {
  const first = body.trim().split("\n")[0];
  return first.length > 100 ? `${first.slice(0, 99)}…` : first;
};

/**
 * Open inline threads. The id is what `reply` takes: on GitHub the thread's node id and its
 * first comment's id, joined by a colon; on Forgejo the first comment's id.
 */
export function openThreads(repo: Repo, number: number, exec: Run = run): Thread[] {
  if (repo.kind === "github") {
    type Node = {
      id: string;
      isResolved: boolean;
      path: string;
      line: number | null;
      originalLine: number | null;
      comments: { nodes: { databaseId: number; author: { login: string } | null; body: string }[] };
    };
    const data = cli<{
      data: { repository: { pullRequest: { reviewThreads: { nodes: Node[] } } } };
    }>(
      repo,
      [
        "api",
        "graphql",
        "-F",
        `owner=${repo.owner}`,
        "-F",
        `repo=${repo.name}`,
        "-F",
        `n=${number}`,
        "-f",
        `query=${THREADS}`,
      ],
      exec,
    );
    return data.data.repository.pullRequest.reviewThreads.nodes
      .filter((t) => !t.isResolved && t.comments.nodes.length)
      .map((t) => {
        const first = t.comments.nodes[0];
        return {
          id: `${t.id}:${first.databaseId}`,
          path: t.path,
          line: t.line ?? t.originalLine,
          author: first.author?.login ?? "ghost",
          body: first.body,
        };
      });
  }
  type Comment = {
    id: number;
    path: string;
    line: number;
    old_line: number;
    author: string;
    body: string;
    resolver: string;
  };
  const comments = cli<Comment[]>(
    repo,
    [
      "pr",
      "review",
      "comments",
      String(number),
      "--json",
      "id,path,line,old_line,author,body,resolver",
      "-L",
      "1000",
    ],
    exec,
  );
  // Forgejo has no thread object: replies share the first comment's path and line
  const threads = new Map<string, Comment>();
  for (const c of [...comments].sort((a, b) => a.id - b.id)) {
    const key = `${c.path}:${c.line}:${c.old_line}`;
    if (!threads.has(key)) threads.set(key, c);
  }
  return [...threads.values()]
    .filter((c) => !c.resolver)
    .map((c) => ({
      id: String(c.id),
      path: c.path,
      line: c.line || c.old_line,
      author: c.author,
      body: c.body,
    }));
}

export type Check = { name: string; state: string; url: string };

export function failingChecks(repo: Repo, number: number, exec: Run = run): Check[] {
  if (repo.kind === "github") {
    const checks = cli<{ name: string; bucket: string; link: string }[]>(
      repo,
      ["pr", "checks", String(number), "--json", "name,bucket,link"],
      exec,
      undefined,
      CHECK_EXITS,
    );
    return (checks ?? [])
      .filter((c) => c.bucket === "fail" || c.bucket === "cancel")
      .map((c) => ({ name: c.name, state: c.bucket, url: c.link }));
  }
  const checks = cli<Check[]>(
    repo,
    ["pr", "checks", String(number), "--json", "name,state,url"],
    exec,
    undefined,
    CHECK_EXITS,
  );
  return (checks ?? []).filter((c) => c.state === "failure" || c.state === "error");
}

/** One line per open thread and failing check */
export function list(repo: Repo, pr: string | undefined, exec: Run = run): string {
  const { number } = loadPr(repo, pr, exec);
  const lines = openThreads(repo, number, exec).map(
    (t) => `thread ${t.id} ${t.path}:${t.line ?? "?"} @${t.author} ${excerpt(t.body)}`,
  );
  for (const c of failingChecks(repo, number, exec))
    lines.push(`check ${c.state} ${c.name} ${c.url}`);
  return lines.join("\n") || "nothing open";
}

/** Replies on a thread, then resolves it; a host that can't resolve leaves it open with a warning */
export function reply(
  repo: Repo,
  pr: string | undefined,
  thread: string,
  bodyFile: string,
  exec: Run = run,
): string {
  const { number } = loadPr(repo, pr, exec);
  if (!fs.existsSync(bodyFile)) throw new ExitError(`no body file ${bodyFile}`, 2);
  if (repo.kind === "github") {
    const [node, comment] = thread.split(":");
    if (!node || !comment) throw new ExitError(`a GitHub thread is <node-id>:<comment-id>`, 2);
    const posted = cli<{ html_url: string }>(
      repo,
      [
        "api",
        "-X",
        "POST",
        `repos/${repo.owner}/${repo.name}/pulls/${number}/comments/${comment}/replies`,
        "-F",
        `body=@${bodyFile}`,
      ],
      exec,
    );
    cli(repo, ["api", "graphql", "-f", `id=${node}`, "-f", `query=${RESOLVE}`], exec);
    return posted.html_url;
  }
  if (!/^\d+$/.test(thread)) throw new ExitError("expected a numeric thread id", 2);
  cliText(repo, ["pr", "review", "reply", String(number), thread, "--body-file", bodyFile], exec);
  try {
    cliText(repo, ["pr", "review", "resolve", String(number), thread], exec);
  } catch (error) {
    if (!(error instanceof ExitError)) throw error;
    console.error(`replied, but the thread stays open: ${error.message}`);
  }
  return `replied to ${thread}`;
}

export function main(argv: string[], exec: Run = run): string {
  const [command, ...rest] = argv;
  const { positional, options } = parseArgs(rest);
  const repo = () => resolveRepo(options.get("remote"), exec);
  if (command === "list" && positional.length <= 1) return list(repo(), positional[0], exec);
  if (command === "reply" && positional.length >= 1 && positional.length <= 2) {
    const bodyFile = options.get("body-file");
    if (!bodyFile) throw new ExitError(USAGE, 2);
    return reply(repo(), positional[1], positional[0], bodyFile, exec);
  }
  throw new ExitError(USAGE, 2);
}

if (import.meta.main) runMain((argv) => main(argv));
