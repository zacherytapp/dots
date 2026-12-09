---
name: pr-host
description: Reads and acts on pull requests on GitHub, Forgejo and Gitea through one script that picks the host CLI, keeps base and head remotes apart, waits on required checks, upserts marker comments, and posts reviews as a review agent. Use when another skill needs a PR's host, state, CI, linked issues, comments, or reviews.
---

# PR host

`pr.ts` is the single way to read, create, merge and comment on a PR. Reach for it before any host CLI call.

```bash
PR_TS=~/.agents/skills/pr-host/scripts/pr.ts
node "$PR_TS" base                                        # {host, cli, repo, remote, defaultBranch}, before a PR exists
node "$PR_TS" create --base <ref> --head <branch|OWNER:BRANCH> --title <t> --body-file <f> [--draft]   # prints the URL
node "$PR_TS" context [PR]                                # one JSON snapshot of the PR
node "$PR_TS" checks [PR] [--wait] [--sha <sha>]          # required checks; --wait blocks until done
node "$PR_TS" comment --marker <m> --body-file <f> [PR | --issue <n>]   # prints the comment URL
node "$PR_TS" review --marker <m> --body-file <f> [--comments-file <f>] [--request-changes] [PR]
node "$PR_TS" reviews [PR] [--out <dir>]                  # full reviews as .tmp/pr-<n>/review-<id>.md
node "$PR_TS" resolve <thread-id>... [--pr <PR>]          # resolve threads by context id (Forgejo has no API: HTTP 405)
node "$PR_TS" ready [PR]                                  # mark a draft ready
node "$PR_TS" merge [PR] --method squash|merge|rebase --sha <sha> [--delete-branch]
```

`PR` is a number, URL or head branch; without one, the current branch's PR. All take `--remote <name>` for the remote that hosts the PR (default `upstream`, else `origin`, else the only remote). Exit codes: 1 failure, 2 usage, 4 no login for the host, 6 the head is not `--sha`, 8 checks still pending.

`scripts/worklist.ts [PR] [--review-body <file>]` prints a line per open thread, failing check and review finding (`<severity> <id> <path>:<line> <author> <excerpt>`) for subagents.

## Picking the PR

Take the PR the user named, else the one this session is working on, else the current branch's. When several are candidates, ask; never pick the first of a list.

## Host and CLI

The host of the PR's base repository decides the CLI: `gh` for GitHub (and hosts `gh` is logged in to), `gt` for Forgejo and Gitea. On exit 4, neither is logged in to that host: use its MCP server if one is connected (`forgejo`, `github`), posting a report as an issue comment (`create_issue_comment`; a `create_pull_review` from your own account stays out of the comment thread, so it does not count). With no MCP server either, stop and tell the user to log in.

## `context` fields

| Field                                              | Meaning                                                                                                          |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `host`, `cli`, `login`                             | the host, the CLI chosen for it, and your login there                                                            |
| `number`, `title`, `url`                           | the PR                                                                                                           |
| `state`, `draft`                                   | `open`, `closed` or `merged`; draft flag                                                                         |
| `mergeable`                                        | `false` is a conflict; `null` means the host is still calculating it                                             |
| `base.repo`, `base.ref`, `base.remote`             | where the PR merges, and the local remote for that repository                                                    |
| `base.isDefault`                                   | `base.ref` is the repository's default branch                                                                    |
| `head.repo`, `head.ref`, `head.sha`, `head.remote` | the PR's branch, its current tip, and the local remote it lives on                                               |
| `reviewDecision`                                   | `approved`, `changes_requested`, `review_required`, or `null`                                                    |
| `checks`                                           | `scope` (`required`; `all` if the base requires none), `state` (pass, fail, pending, none), `failing`, `pending` |
| `unresolvedThreads[]`                              | `id` (what `resolve` takes), `path`, `line`, `author`, `url`, `body` excerpt of each open inline thread          |
| `linkedIssues[]`                                   | `repo`, `number`, `closes` (merging closes it), `state`, `title`, `url`                                          |

`base.remote` and `head.remote` differ on a fork, and either is `null` when no local remote points at that repository. Fetch, push and delete through the matching one; `origin` is just a name.

## Commands

- **`checks --wait`** without `--sha` guards on local `HEAD` when the PR's head branch is checked out.
- **`comment`** upserts your comment carrying `<!-- <marker> -->`, adding the marker when the body lacks it. Each skill owns one marker, `<skill>:<purpose>`, so reruns edit one comment.
- **`review`** posts as the host's review agent (on Forgejo and Gitea, the `gt-reviewer` login) with `--comments-file`'s inline comments (an array of `path`, `body`, `new_position`). When the agent has no login or can't see the repository, it upserts your `--marker` comment instead. It prints `as` (`reviewer` or `user`), `login`, `url`, and the fallback `reason`.
- **`reviews`** prints `id`, `author`, `state`, `commit`, `url`, `file` per review. Read the files; `context` holds only excerpts.
- **`merge`** refuses with exit 6 when the head moved past `--sha` and prints `mergeCommit`. `--delete-branch` deletes the recorded `head.repo`/`head.ref` on the host, reporting `branchDeleted: false` and a `reason` when protection or permissions stop it.

## Anything else

For operations `pr.ts` does not cover (review requests, run logs, issue comments and closing), call the chosen CLI and filter its JSON with its own `--jq`. Read field names from `gt schema <command>` or `gh <command> --help` instead of guessing: `gt` names the head branch `head` and its tip `head_sha`.
