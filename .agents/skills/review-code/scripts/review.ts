#!/usr/bin/env node
// Finds the commit your last review of a PR covered, and posts a review with inline comments,
// on GitHub (gh) or Forgejo (gt).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type Repo,
  type Run,
  ExitError,
  cli,
  cliText,
  loadPr,
  login,
  parseArgs,
  resolveRepo,
  run,
  runMain,
} from "./host.ts";

const USAGE = `usage:
  review.ts last [<pr>] [--remote <name>]
  review.ts post [<pr>] --event comment|request-changes|approve --body-file <file>
                 [--comments-file <file>] [--remote <name>]`;

export type Comment = { path: string; line: number; body: string };

/** The commits of your submitted, undismissed reviews, oldest first */
function submittedReviewCommits(repo: Repo, number: number, you: string, exec: Run): string[] {
  if (repo.kind === "github") {
    const endpoint = `repos/${repo.owner}/${repo.name}/pulls/${number}/reviews`;
    type Review = { user: { login: string }; state: string; commit_id: string };
    return cli<Review[][]>(repo, ["api", endpoint, "--paginate", "--slurp"], exec)
      .flat()
      .filter((r) => r.user.login === you && !["PENDING", "DISMISSED"].includes(r.state))
      .map((r) => r.commit_id);
  }
  type Review = { author: string; state: string; commit: string; dismissed: boolean };
  const fields = "author,state,commit,dismissed";
  return cli<Review[]>(
    repo,
    ["pr", "review", "list", String(number), "--json", fields, "-L", "1000"],
    exec,
  )
    .filter((r) => r.author === you && !r.dismissed && r.state !== "PENDING")
    .map((r) => r.commit);
}

/**
 * The commit your latest submitted review covered, when it is still in HEAD's history;
 * empty when there is none or the branch was rewritten since, so the caller reviews in full.
 */
export function lastReviewed(repo: Repo, pr: string | undefined, exec: Run = run): string {
  const { number } = loadPr(repo, pr, exec);
  const sha = submittedReviewCommits(repo, number, login(repo, exec), exec).at(-1);
  if (!sha) return "";
  if (exec("git", ["merge-base", "--is-ancestor", sha, "HEAD"]).code !== 0) {
    console.error(`${sha} is not in HEAD's history (rewritten or not fetched); review in full`);
    return "";
  }
  return sha;
}

const EVENTS = {
  comment: { github: "COMMENT", forgejo: "--comment" },
  "request-changes": { github: "REQUEST_CHANGES", forgejo: "--request-changes" },
  approve: { github: "APPROVE", forgejo: "--approve" },
} as const;

/** Posts the review on the PR's head, which must be the checked-out HEAD; prints its URL */
export function post(
  repo: Repo,
  pr: string | undefined,
  options: { event: string; bodyFile: string; commentsFile?: string },
  exec: Run = run,
): string {
  if (!(options.event in EVENTS)) throw new ExitError(`unknown --event ${options.event}`, 2);
  let event = options.event as keyof typeof EVENTS;
  const body = fs.readFileSync(options.bodyFile, "utf8");
  const comments = options.commentsFile
    ? (JSON.parse(fs.readFileSync(options.commentsFile, "utf8")) as Comment[])
    : [];
  const target = loadPr(repo, pr, exec);
  const head = exec("git", ["rev-parse", "HEAD"]).stdout.trim();
  if (head !== target.headSha)
    throw new ExitError(`PR head is ${target.headSha}, but HEAD is ${head}; review again`, 6);
  // Both hosts refuse an approval or change request on your own PR
  if (event !== "comment" && target.author === login(repo, exec)) {
    console.error(`your own PR: posting as a comment; the body states the verdict`);
    event = "comment";
  }

  if (repo.kind === "github") {
    const review = cli<{ html_url: string }>(
      repo,
      [
        "api",
        "-X",
        "POST",
        `repos/${repo.owner}/${repo.name}/pulls/${target.number}/reviews`,
        "--input",
        "-",
      ],
      exec,
      JSON.stringify({
        commit_id: target.headSha,
        event: EVENTS[event].github,
        body,
        comments: comments.map((c) => ({ ...c, side: "RIGHT" })),
      }),
    );
    return review.html_url;
  }

  const args = ["pr", "review", String(target.number), "--commit", target.headSha];
  args.push(EVENTS[event].forgejo, "--body-file", options.bodyFile, "--yes");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-"));
  try {
    if (comments.length) {
      const file = path.join(dir, "comments.json");
      const positioned = comments.map((c) => ({
        path: c.path,
        body: c.body,
        new_position: c.line,
      }));
      fs.writeFileSync(file, JSON.stringify(positioned));
      args.push("--comments-file", file);
    }
    cliText(repo, args, exec);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return `https://${repo.host}/${repo.owner}/${repo.name}/pulls/${target.number}`;
}

export function main(argv: string[], exec: Run = run): string {
  const [command, ...rest] = argv;
  const { positional, options } = parseArgs(rest);
  if (positional.length > 1) throw new ExitError(USAGE, 2);
  const repo = () => resolveRepo(options.get("remote"), exec);
  if (command === "last") return lastReviewed(repo(), positional[0], exec);
  if (command === "post") {
    const event = options.get("event");
    const bodyFile = options.get("body-file");
    if (!event || !bodyFile) throw new ExitError(USAGE, 2);
    return post(
      repo(),
      positional[0],
      { event, bodyFile, commentsFile: options.get("comments-file") },
      exec,
    );
  }
  throw new ExitError(USAGE, 2);
}

if (import.meta.main) runMain((argv) => main(argv));
