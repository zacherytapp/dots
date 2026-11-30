---
name: pr-host
description: Reads and acts on pull requests on GitHub, Forgejo and Gitea through one script that picks the host CLI, keeps base and head remotes apart, waits on required checks, upserts marker comments, and posts reviews as a review agent. Use when another skill needs a PR's host, state, CI, linked issues, comments, or reviews.
---

# PR host

`pr.ts` is the single way to read a PR, wait on its CI, and post a skill's report comment. Reach for its output before any host CLI call; it already answers what agents otherwise rediscover with `--help`, `git remote -v`, MCP lookups and polling loops.

```bash
PR_TS=~/.agents/skills/pr-host/scripts/pr.ts
node "$PR_TS" context [PR]                                # one JSON snapshot of the PR
node "$PR_TS" checks [PR] [--wait] [--sha <sha>]          # required checks; --wait blocks until done
node "$PR_TS" comment --marker <m> --body-file <f> [PR | --issue <n>]   # prints the comment URL
node "$PR_TS" review --marker <m> --body-file <f> [--comments-file <f>] [--request-changes] [PR]
```

`PR` is a number, URL or head branch; without one, the current branch's PR. All take `--remote <name>` for the remote that hosts the PR (default `upstream`, else `origin`, else the only remote). Exit codes: 1 failure, 2 usage, 4 no login for the host, 6 the head is not `--sha`, 8 checks still pending.

## Host and CLI

The **host** of the PR's base repository decides the CLI: `gh` for GitHub (and hosts `gh` is logged in to), `gt`, the Gitea CLI, for Forgejo and Gitea. What is installed never decides. `pr.ts` checks the login itself, falling back from `gt`'s keyring login to the `tea` wrapper's env login (`with-secrets forgejo`), which sandboxed agent shells can still reach; exit 4 means neither is logged in to that host. Then use the host's MCP server if one is connected (`forgejo`, `github`), else stop and tell the user to log in.

## `context` fields

| Field                                              | Meaning                                                                                                                             |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `host`, `cli`, `login`                             | the host, the CLI chosen for it, and your login there                                                                               |
| `number`, `title`, `url`                           | the PR                                                                                                                              |
| `state`, `draft`                                   | `open`, `closed` or `merged`; draft flag                                                                                            |
| `mergeable`                                        | `false` is a conflict; `null` means the host is still calculating it                                                                |
| `base.repo`, `base.ref`, `base.remote`             | where the PR merges, and the local remote for that repository                                                                       |
| `head.repo`, `head.ref`, `head.sha`, `head.remote` | the PR's branch, its current tip, and the local remote it lives on                                                                  |
| `reviewDecision`                                   | `approved`, `changes_requested`, `review_required`, or `null`                                                                       |
| `checks`                                           | `scope` (`required`, or `all` when the base requires none), `state` (`pass`, `fail`, `pending`, `none`), `failing`, `pending` names |
| `unresolvedThreads[]`                              | `id` (what resolving takes), `path`, `line`, `author`, `url`, `body` excerpt of each open inline conversation                       |
| `linkedIssues[]`                                   | `repo`, `number`, `closes` (merging closes it), `state`, `title`, `url`                                                             |

`base.remote` and `head.remote` differ on a fork, and either is `null` when no local remote points at that repository. Fetch, push and delete through the matching one; `origin` is just a name.

## Comments

`comment` finds your comment carrying `<!-- <marker> -->` on the PR or `--issue`, edits it, or creates one, and prints its URL. The body file may include the marker line; it is added when missing. Each skill owns one marker, named `<skill>:<purpose>`, so reruns update one comment instead of stacking new ones.

## Reviews

`review` submits a review as the host's **review agent**: on Forgejo and Gitea, the account `gt-reviewer` logs in as (`with-secrets forgejo-agent`), with the inline comments from `--comments-file` (an array of `path`, `body`, `new_position`). When the host has no agent, or the agent has no login or cannot see the repository, it upserts your `--marker` comment with the body instead, so the findings always land. It prints JSON: `as` (`reviewer` or `user`), `login`, `url`, and `reason` for a fallback. A rerun adds a new review; the host counts each reviewer's latest.

## Anything else

For operations `pr.ts` does not cover (`pr create`, `pr merge`, `pr ready`, review requests, run logs), call the chosen CLI and filter its JSON with its own `--jq`; neither CLI needs `python3` or `jq` piped after it. Read field names from `gt schema <command>` or `gh <command> --help` instead of guessing: `gt` names the head branch `head` and its tip `head_sha`.
