/**
 * The two host CLIs behind one interface: `gh` for GitHub, `gt` (the Gitea CLI) for Forgejo and
 * Gitea. Each adapter runs its CLI and normalizes the JSON; pr.ts never branches on the CLI.
 */

export type Cli = "gh" | "gt";
export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}
/** Runs a command; `stream` sends its output to stderr instead of capturing it. */
export type Run = (
  cmd: string,
  args: string[],
  opts?: { input?: string; stream?: boolean },
) => Result;

/** A repository on a host; `base` is what the CLI's repo flag prefixes to OWNER/REPO. */
export interface Repo {
  host: string;
  base: string;
  repo: string;
  /** The command that runs `gt` for this login: a wrapper holding an env login, else `gt` */
  bin?: string;
}
export type ReviewEvent = "comment" | "request_changes";
export interface ReviewOpts {
  event: ReviewEvent;
  body: string;
  /** A JSON file of inline comments: an array of path, body and new_position */
  commentsFile?: string;
}
export type Outcome = "pass" | "fail" | "pending";
export interface Thread {
  /** What resolving takes: the GitHub thread node id, or the Forgejo/Gitea comment id */
  id: string | number;
  path: string;
  line: number | null;
  author: string | null;
  url: string | null;
  body: string;
}
/** A submitted review with its full body and inline comments */
export interface Review {
  id: number;
  author: string | null;
  /** Lower-case: approved, request_changes (GitHub: changes_requested), comment, ... */
  state: string;
  submittedAt: string | null;
  /** The head commit the review was made against */
  commit: string | null;
  url: string | null;
  body: string;
  comments: ReviewComment[];
}
export interface ReviewComment {
  id: number;
  path: string;
  line: number | null;
  author: string | null;
  url: string | null;
  body: string;
  /** null where the host's REST API does not say (GitHub) */
  resolved: boolean | null;
}
export interface View {
  number: number;
  title: string;
  url: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  /** null while the host is still calculating it */
  mergeable: boolean | null;
  baseRef: string;
  headRef: string;
  headSha: string;
  headRepo: string | null;
  /** The commit the host made when merging; null until merged */
  mergeCommit: string | null;
  reviewDecision: string | null;
  body: string;
  /** Issues the host itself links as closed by the PR (GitHub only) */
  closing: { repo: string; number: number }[];
}
export interface Issue {
  state: string | null;
  title: string | null;
  url: string | null;
  pull: boolean;
}
export interface HostComment {
  id: number;
  body: string;
  url: string;
  author: string | null;
}
export interface PullSummary {
  number: number;
  url: string;
  state: "open" | "closed" | "merged";
  headRef: string;
  headSha: string;
  headRepo: string | null;
}
export type MergeMethod = "squash" | "merge" | "rebase";
export interface CreateOpts {
  base: string;
  /** BRANCH, or OWNER:BRANCH for a fork */
  head: string;
  title: string;
  bodyFile: string;
  draft: boolean;
  /** The local remote for the base repository, where the CLI wants one */
  remote: string | null;
}
export interface Check {
  name: string;
  outcome: Outcome;
}

export interface Host {
  cli: Cli;
  view(run: Run, r: Repo, selector: string): View;
  /** Checks of the PR head; null when `required` and the base branch requires none */
  checks(run: Run, r: Repo, number: number, required: boolean): Check[] | null;
  /** Blocks until the checks finish, streaming the CLI's progress to stderr */
  watch(run: Run, r: Repo, number: number, required: boolean): void;
  threads(run: Run, r: Repo, number: number): Thread[];
  /** Every submitted review, oldest first, with untruncated bodies */
  reviews(run: Run, r: Repo, number: number): Review[];
  issue(run: Run, r: Repo, number: number): Issue | null;
  comments(run: Run, r: Repo, number: number): HostComment[];
  /** Edits comment `id`, or creates one when `id` is null; returns its URL */
  saveComment(run: Run, r: Repo, number: number, id: number | null, body: string): string;
  pulls(run: Run, r: Repo): PullSummary[];
  /** Submits a review as the login `r` runs under; returns its URL. Only where an agent can review */
  review?(run: Run, r: Repo, number: number, opts: ReviewOpts): string;
  /** The repository's default branch */
  defaultBranch(run: Run, r: Repo): string;
  /** Resolves inline conversations by the ids `threads` reports; throws when one fails */
  resolve(run: Run, r: Repo, number: number, ids: (string | number)[]): void;
  /** Merges only while the head is `sha`; exit 6 from the CLI means it moved */
  merge(run: Run, r: Repo, number: number, method: MergeMethod, sha: string): void;
  /** Deletes a branch of `repo` (OWNER/REPO); returns why it could not, else null */
  deleteBranch(run: Run, r: Repo, repo: string, ref: string): string | null;
  ready(run: Run, r: Repo, number: number): void;
  /** Creates the PR in `r`; returns its URL */
  create(run: Run, r: Repo, opts: CreateOpts): string;
}

export class ExitError extends Error {
  readonly code: number;
  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

export function json<T>(r: Result, what: string): T {
  try {
    return JSON.parse(r.stdout) as T;
  } catch {
    const detail = r.stderr.trim() || r.stdout.trim() || `exit ${r.code}`;
    throw new ExitError(`${what}: ${detail}`, r.code === 4 ? 4 : 1);
  }
}

const NO_REQUIRED = /requires? no checks|no required checks/i;
const NO_CHECKS = /no checks reported/i;

/** Runs `<cli> pr checks --json`, which exits non-zero while checks are pending or failing. */
function checkRows<T>(
  run: Run,
  cmd: string,
  args: string[],
  fields: string,
  required: boolean,
): T[] | null {
  const cli = cmd === "gh" ? "gh" : "gt";
  const r = run(cmd, [...args, ...(required ? ["--required"] : []), "--json", fields]);
  if (r.stdout.trim().startsWith("[")) return JSON.parse(r.stdout) as T[];
  if (required && NO_REQUIRED.test(r.stderr)) return null;
  if (NO_CHECKS.test(r.stderr)) return [];
  return json<T[]>(r, `${cli} pr checks`);
}

function excerpt(body = ""): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > 200 ? `${flat.slice(0, 199)}…` : flat;
}

function lower<T extends string>(value: string | null | undefined): T | null {
  return value ? (value.toLowerCase() as T) : null;
}

const arg = (r: Repo) => `${r.base}/${r.repo}`;

// ---------- GitHub ----------

type GhView = {
  number: number;
  title: string;
  url: string;
  state: string;
  isDraft: boolean;
  mergeable: string;
  reviewDecision: string;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  headRepository: { nameWithOwner?: string } | null;
  mergeCommit?: { oid: string } | null;
  body: string;
  closingIssuesReferences: {
    number: number;
    repository: { name: string; owner: { login: string } };
  }[];
};
type GhThread = {
  id: string;
  isResolved: boolean;
  path: string;
  line: number | null;
  comments: { nodes: { url: string; body: string; author: { login: string } | null }[] };
};
type GhComment = { id: number; body: string; html_url: string; user: { login: string } | null };
type GhPull = {
  number: number;
  url: string;
  state: string;
  headRefName: string;
  headRefOid: string;
  headRepository: { name: string } | null;
  headRepositoryOwner: { login: string } | null;
};

const GH_VIEW =
  "number,title,url,state,isDraft,mergeable,reviewDecision,baseRefName,headRefName,headRefOid,headRepository,mergeCommit,body,closingIssuesReferences";
const GH_BUCKET: Record<string, Outcome> = {
  pass: "pass",
  skipping: "pass",
  fail: "fail",
  cancel: "fail",
};
type GhReview = {
  id: number;
  user?: { login: string } | null;
  state: string;
  submitted_at?: string | null;
  commit_id?: string | null;
  html_url?: string;
  body?: string | null;
};
type GhReviewComment = {
  id: number;
  pull_request_review_id: number | null;
  path: string;
  line?: number | null;
  original_line?: number | null;
  user?: { login: string } | null;
  html_url?: string;
  body?: string;
};
const GH_RESOLVE = `mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{id isResolved}}}`;
const GH_THREADS = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{id isResolved path line comments(first:1){nodes{url body author{login}}}}}}}}`;

const refPath = (ref: string) => ref.split("/").map(encodeURIComponent).join("/");
const failure = (res: Result) => res.stderr.trim() || res.stdout.trim() || `exit ${res.code}`;

export const gh: Host = {
  cli: "gh",
  defaultBranch(run, r) {
    const args = ["repo", "view", arg(r), "--json", "defaultBranchRef"];
    return json<{ defaultBranchRef: { name: string } }>(run("gh", args), "gh repo view")
      .defaultBranchRef.name;
  },
  resolve(run, r, _number, ids) {
    for (const id of ids) {
      const args = ["api", "graphql", "--hostname", r.host, "-f", `query=${GH_RESOLVE}`];
      const res = run("gh", [...args, "-f", `id=${id}`]);
      if (res.code !== 0) throw new ExitError(`gh resolve ${id}: ${failure(res)}`);
    }
  },
  merge(run, r, number, method, sha) {
    const args = ["pr", "merge", String(number), "-R", arg(r), `--${method}`];
    const res = run("gh", [...args, "--match-head-commit", sha]);
    if (res.code !== 0) throw new ExitError(`gh pr merge: ${failure(res)}`, res.code === 6 ? 6 : 1);
  },
  deleteBranch(run, r, repo, ref) {
    const path = `repos/${repo}/git/refs/heads/${refPath(ref)}`;
    const res = run("gh", ["api", "--hostname", r.host, "-X", "DELETE", path]);
    return res.code === 0 ? null : failure(res);
  },
  ready(run, r, number) {
    const res = run("gh", ["pr", "ready", String(number), "-R", arg(r)]);
    if (res.code !== 0) throw new ExitError(`gh pr ready: ${failure(res)}`);
  },
  create(run, r, o) {
    const args = ["pr", "create", "--repo", arg(r), "--base", o.base, "--head", o.head];
    const rest = ["--title", o.title, "--body-file", o.bodyFile, ...(o.draft ? ["--draft"] : [])];
    const res = run("gh", [...args, ...rest]);
    const url = res.stdout.trim().split("\n").pop() ?? "";
    if (res.code !== 0 || !/^https?:\/\//.test(url)) {
      throw new ExitError(`gh pr create: ${failure(res)}`, res.code === 4 ? 4 : 1);
    }
    return url;
  },
  view(run, r, selector) {
    const args = ["pr", "view", selector, "-R", arg(r), "--json", GH_VIEW];
    const v = json<GhView>(run("gh", args), "gh pr view");
    return {
      number: v.number,
      title: v.title,
      url: v.url,
      state: v.state.toLowerCase() as View["state"],
      draft: v.isDraft,
      mergeable: v.mergeable === "MERGEABLE" ? true : v.mergeable === "CONFLICTING" ? false : null,
      baseRef: v.baseRefName,
      headRef: v.headRefName,
      headSha: v.headRefOid,
      headRepo: v.headRepository?.nameWithOwner ?? null,
      mergeCommit: v.mergeCommit?.oid ?? null,
      reviewDecision: lower(v.reviewDecision),
      body: v.body ?? "",
      closing: (v.closingIssuesReferences ?? []).map((i) => ({
        repo: `${i.repository.owner.login}/${i.repository.name}`,
        number: i.number,
      })),
    };
  },
  checks(run, r, number, required) {
    const args = ["pr", "checks", String(number), "-R", arg(r)];
    const rows = checkRows<{ name: string; bucket: string }>(
      run,
      "gh",
      args,
      "name,bucket",
      required,
    );
    return rows?.map((c) => ({ name: c.name, outcome: GH_BUCKET[c.bucket] ?? "pending" })) ?? null;
  },
  watch(run, r, number, required) {
    const args = [
      "pr",
      "checks",
      String(number),
      "-R",
      arg(r),
      ...(required ? ["--required"] : []),
    ];
    run("gh", [...args, "--watch", "--fail-fast"], { stream: true });
  },
  threads(run, r, number) {
    const [owner, name] = r.repo.split("/");
    const vars = [`owner=${owner}`, `name=${name}`, `number=${number}`].flatMap((v) => ["-F", v]);
    const args = ["api", "graphql", "--hostname", r.host, "-f", `query=${GH_THREADS}`, ...vars];
    type Data = { data: { repository: { pullRequest: { reviewThreads: { nodes: GhThread[] } } } } };
    const nodes = json<Data>(run("gh", args), "gh api graphql").data.repository.pullRequest
      .reviewThreads.nodes;
    return nodes
      .filter((n) => !n.isResolved)
      .map((n) => {
        const first = n.comments.nodes[0];
        return {
          id: n.id,
          path: n.path,
          line: n.line,
          author: first?.author?.login ?? null,
          url: first?.url ?? null,
          body: excerpt(first?.body),
        };
      });
  },
  reviews(run, r, number) {
    const list = <T>(what: string) => {
      const path = `repos/${r.repo}/pulls/${number}/${what}`;
      const args = ["api", "--hostname", r.host, "--paginate", "--slurp", path];
      return json<T[][]>(run("gh", args), `gh api ${what}`).flat();
    };
    const comments = list<GhReviewComment>("comments");
    return list<GhReview>("reviews").map((v) => ({
      id: v.id,
      author: v.user?.login ?? null,
      state: v.state.toLowerCase(),
      submittedAt: v.submitted_at ?? null,
      commit: v.commit_id || null,
      url: v.html_url ?? null,
      body: v.body ?? "",
      comments: comments
        .filter((c) => c.pull_request_review_id === v.id)
        .map((c) => ({
          id: c.id,
          path: c.path,
          line: c.line ?? c.original_line ?? null,
          author: c.user?.login ?? null,
          url: c.html_url ?? null,
          body: c.body ?? "",
          resolved: null,
        })),
    }));
  },
  issue(run, r, number) {
    const args = ["issue", "view", String(number), "-R", arg(r), "--json", "state,title,url"];
    const res = run("gh", args);
    if (res.code !== 0) return null;
    const i = JSON.parse(res.stdout) as { state: string; title: string; url: string };
    return { state: lower(i.state), title: i.title, url: i.url, pull: /\/pull\/\d+/.test(i.url) };
  },
  comments(run, r, number) {
    const path = `repos/${r.repo}/issues/${number}/comments`;
    const args = ["api", "--hostname", r.host, "--paginate", "--slurp", path];
    return json<GhComment[][]>(run("gh", args), "gh api comments")
      .flat()
      .map((c) => ({ id: c.id, body: c.body, url: c.html_url, author: c.user?.login ?? null }));
  },
  saveComment(run, r, number, id, body) {
    const path = id
      ? `repos/${r.repo}/issues/comments/${id}`
      : `repos/${r.repo}/issues/${number}/comments`;
    const args = ["api", "--hostname", r.host, "-X", id ? "PATCH" : "POST", path, "--input", "-"];
    const res = run("gh", args, { input: JSON.stringify({ body }) });
    return json<{ html_url: string }>(res, "gh api comment").html_url;
  },
  pulls(run, r) {
    const fields = "number,url,state,headRefName,headRefOid,headRepository,headRepositoryOwner";
    const args = [
      "pr",
      "list",
      "-R",
      arg(r),
      "--state",
      "all",
      "--limit",
      "1000",
      "--json",
      fields,
    ];
    return json<GhPull[]>(run("gh", args), "gh pr list").map((p) => ({
      number: p.number,
      url: p.url,
      state: p.state.toLowerCase() as PullSummary["state"],
      headRef: p.headRefName,
      headSha: p.headRefOid,
      headRepo:
        p.headRepository && p.headRepositoryOwner
          ? `${p.headRepositoryOwner.login}/${p.headRepository.name}`
          : null,
    }));
  },
};

// ---------- Forgejo and Gitea ----------

type GtView = {
  number: number;
  title: string;
  url: string;
  state: string;
  draft: boolean;
  mergeable: boolean | null;
  review_decision: string;
  base: string;
  head: string;
  head_repo: string;
  head_sha: string;
  merge_commit_sha?: string | null;
  body: string;
};
type GtReview = {
  id: number;
  author?: string;
  state: string;
  submitted_at?: string;
  commit?: string;
  url?: string | null;
  body?: string;
};
type GtReviewComment = {
  id: number;
  review_id?: number;
  path: string;
  line?: number;
  old_line?: number;
  resolver?: string;
  author?: string;
  url?: string;
  body?: string;
};
type GtPull = {
  number: number;
  url: string;
  state: string;
  head: string;
  head_sha: string;
  head_repo: string;
};

const GT_VIEW =
  "number,title,url,state,draft,mergeable,review_decision,base,head,head_repo,head_sha,merge_commit_sha,body";
const GT_STATE: Record<string, Outcome> = {
  success: "pass",
  warning: "pass",
  skipped: "pass",
  failure: "fail",
  error: "fail",
};

/** Forgejo/Gitea marks a conversation resolved on one comment; its replies share path and line. */
export function gtThreads(comments: GtReviewComment[]): Thread[] {
  const groups = new Map<string, GtReviewComment[]>();
  for (const c of comments) {
    const key = `${c.path}\0${c.line || 0}\0${c.old_line || 0}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.values()]
    .filter((group) => !group.some((c) => c.resolver))
    .map(([first]) => ({
      id: first.id,
      path: first.path,
      line: first.line || first.old_line || null,
      author: first.author || null,
      url: first.url || null,
      body: excerpt(first.body),
    }));
}

const gtBin = (r: Repo) => r.bin ?? "gt";

export const gt: Host = {
  cli: "gt",
  defaultBranch(run, r) {
    const args = ["repo", "view", "--repo", arg(r), "--json", "default_branch"];
    return json<{ default_branch: string }>(run(gtBin(r), args), "gt repo view").default_branch;
  },
  resolve(run, r, number, ids) {
    for (const id of ids) {
      const res = run(gtBin(r), [
        "pr",
        "review",
        "resolve",
        String(number),
        String(id),
        "--repo",
        arg(r),
      ]);
      if (res.code !== 0) {
        // Forgejo (through 17) has no resolve endpoint and answers 405
        const hint = /HTTP 405/.test(res.stderr)
          ? "; this host's API cannot resolve conversations, so resolve them in the web UI"
          : "";
        throw new ExitError(`gt pr review resolve ${id}: ${failure(res)}${hint}`);
      }
    }
  },
  merge(run, r, number, method, sha) {
    const args = ["pr", "merge", String(number), "--repo", arg(r), "--method", method];
    const res = run(gtBin(r), [...args, "--match-head-commit", sha, "--yes"]);
    if (res.code !== 0) throw new ExitError(`gt pr merge: ${failure(res)}`, res.code === 6 ? 6 : 1);
  },
  deleteBranch(run, r, repo, ref) {
    const path = `repos/${repo}/branches/${refPath(ref)}`;
    const res = run(gtBin(r), ["api", "-X", "DELETE", "--host", r.base, path]);
    return res.code === 0 ? null : failure(res);
  },
  ready(run, r, number) {
    const res = run(gtBin(r), ["pr", "ready", String(number), "--repo", arg(r)]);
    if (res.code !== 0) throw new ExitError(`gt pr ready: ${failure(res)}`);
  },
  create(run, r, o) {
    const where = o.remote ? ["--remote", o.remote] : ["--repo", arg(r)];
    const args = ["pr", "create", ...where, "--base", o.base, "--head", o.head];
    const rest = ["--title", o.title, "--body-file", o.bodyFile, ...(o.draft ? ["--draft"] : [])];
    const res = run(gtBin(r), [...args, ...rest, "--yes", "--json", "url"]);
    return json<{ url: string }>(res, "gt pr create").url;
  },
  review(run, r, number, opts) {
    const event = opts.event === "request_changes" ? "--request-changes" : "--comment";
    const inline = opts.commentsFile ? ["--comments-file", opts.commentsFile] : [];
    const args = ["pr", "review", String(number), "--repo", arg(r), event, "--body-file", "-"];
    const res = run(gtBin(r), [...args, ...inline, "--yes", "--json", "url"], {
      input: opts.body,
    });
    return json<{ url: string }>(res, "gt pr review").url;
  },
  view(run, r, selector) {
    const args = ["pr", "view", selector, "--repo", arg(r), "--json", GT_VIEW];
    const v = json<GtView>(run(gtBin(r), args), "gt pr view");
    return {
      number: v.number,
      title: v.title,
      url: v.url,
      state: v.state.toLowerCase() as View["state"],
      draft: v.draft,
      mergeable: typeof v.mergeable === "boolean" ? v.mergeable : null,
      baseRef: v.base,
      headRef: v.head,
      headSha: v.head_sha,
      headRepo: v.head_repo || null,
      mergeCommit: v.merge_commit_sha || null,
      reviewDecision: lower(v.review_decision),
      body: v.body ?? "",
      closing: [],
    };
  },
  checks(run, r, number, required) {
    const args = ["pr", "checks", String(number), "--repo", arg(r)];
    const rows = checkRows<{ name: string; state: string }>(
      run,
      gtBin(r),
      args,
      "name,state",
      required,
    );
    return (
      rows?.map((c) => ({
        name: c.name,
        outcome: GT_STATE[c.state?.toLowerCase()] ?? "pending",
      })) ?? null
    );
  },
  watch(run, r, number, required) {
    const args = [
      "pr",
      "checks",
      String(number),
      "--repo",
      arg(r),
      ...(required ? ["--required"] : []),
    ];
    run(gtBin(r), [...args, "--watch"], { stream: true });
  },
  threads(run, r, number) {
    const fields = "id,path,line,old_line,resolver,author,url,body";
    const args = ["pr", "review", "comments", String(number), "--repo", arg(r), "--json", fields];
    return gtThreads(json(run(gtBin(r), args), "gt pr review comments"));
  },
  reviews(run, r, number) {
    const list = <T>(what: string[], fields: string) => {
      const args = ["pr", "review", ...what, String(number), "--repo", arg(r), "--limit", "1000"];
      return json<T[]>(run(gtBin(r), [...args, "--json", fields]), `gt pr review ${what[0]}`);
    };
    const comments = list<GtReviewComment>(
      ["comments"],
      "id,review_id,path,line,old_line,resolver,author,url,body",
    );
    return list<GtReview>(["list"], "id,author,state,submitted_at,commit,url,body").map((v) => ({
      id: v.id,
      author: v.author || null,
      state: v.state.toLowerCase(),
      submittedAt: v.submitted_at || null,
      commit: v.commit || null,
      url: v.url || null,
      body: v.body ?? "",
      comments: comments
        .filter((c) => c.review_id === v.id)
        .map((c) => ({
          id: c.id,
          path: c.path,
          line: c.line || c.old_line || null,
          author: c.author || null,
          url: c.url || null,
          body: c.body ?? "",
          resolved: Boolean(c.resolver),
        })),
    }));
  },
  issue(run, r, number) {
    const fields = "kind,state,title,url";
    const res = run(gtBin(r), [
      "issue",
      "view",
      String(number),
      "--repo",
      arg(r),
      "--json",
      fields,
    ]);
    if (res.code !== 0) return null;
    const i = JSON.parse(res.stdout) as { kind: string; state: string; title: string; url: string };
    return { state: lower(i.state), title: i.title, url: i.url, pull: i.kind === "pull" };
  },
  comments(run, r, number) {
    const args = ["issue", "comment", "list", String(number), "--repo", arg(r), "--limit", "1000"];
    type GtComment = { id: number; body: string; url: string; author: string };
    return json<GtComment[]>(
      run(gtBin(r), [...args, "--json", "id,body,url,author"]),
      "gt comments",
    ).map((c) => ({ ...c, author: c.author || null }));
  },
  saveComment(run, r, number, id, body) {
    const verb = id ? ["edit", String(id)] : ["create", String(number)];
    const args = [
      "issue",
      "comment",
      ...verb,
      "--repo",
      arg(r),
      "--body-file",
      "-",
      "--json",
      "url",
    ];
    return json<{ url: string }>(
      run(gtBin(r), args, { input: body }),
      `gt issue comment ${verb[0]}`,
    ).url;
  },
  pulls(run, r) {
    const fields = "number,url,state,head,head_sha,head_repo";
    const args = [
      "pr",
      "list",
      "--repo",
      arg(r),
      "--state",
      "all",
      "--limit",
      "1000",
      "--json",
      fields,
    ];
    return json<GtPull[]>(run(gtBin(r), args), "gt pr list").map((p) => ({
      number: p.number,
      url: p.url,
      state: p.state.toLowerCase() as PullSummary["state"],
      headRef: p.head,
      headSha: p.head_sha,
      headRepo: p.head_repo || null,
    }));
  },
};
