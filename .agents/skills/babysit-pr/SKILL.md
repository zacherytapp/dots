---
name: babysit-pr
description: Reviews a GitHub, Forgejo or Gitea pull request and keeps it merge-ready through CI, feedback and conflicts. Use when a PR was just filed or needs CI, feedback, conflict, or review work.
---

# Babysit a PR

Drive the PR to **merge-ready**, the bar [merge-pr-into-main](../merge-pr-into-main/SKILL.md) merges on. A PR is merge-ready at a given head SHA when it is open and targets the intended base, has no unresolved review blockers or actionable in-scope human feedback, its required checks pass on that SHA, and it has no conflicts. Merge-ready is the goal, not zero comments.

## 1. Load the PR

Identify the PR from the user or the current branch; when several are candidates, ask rather than pick the first. Read its state through [pr-host](../pr-host/SKILL.md):

```bash
node ~/.agents/skills/pr-host/scripts/pr.ts context "$PR" > .tmp/pr-context.json
```

It gives the host CLI, base and head remotes, head SHA, `mergeable`, `reviewDecision`, required `checks`, `unresolvedThreads` and `linkedIssues`; set `BASE_REMOTE` and `BASE` from `base.remote` and `base.ref`. Fetch review bodies and top-level comments with the host CLI when you need their text (`gh pr view --json reviews,comments`, `gt pr review list` and `gt pr comment list`). Stop when `pr.ts` exits 4 and no MCP server for the host is connected.

## 2. Review

On the first round, fetch the base (`git fetch "$BASE_REMOTE" "$BASE"`), then read and follow [review-code](../review-code/SKILL.md) with `FETCH_HEAD` as the fixed point and the PR's linked issue or description as the spec. It posts the findings as a PR comment, each tagged **blocker** or **nit**. For Salesforce changes, read and follow [sf-review-code](../sf-review-code/SKILL.md) instead.

Later rounds skip this step; `implement-pr-fixes` reviews its own fixes.

## 3. Fix

The worklist is the review's blockers, actionable in-scope human feedback, every entry in `unresolvedThreads`, and every name in `checks.failing`. Hand it to [implement-pr-fixes](../implement-pr-fixes/SKILL.md), which fixes it in the existing branch and environment, gets CI green, and posts the issues-addressed comment. Leave subjective nits and out-of-scope suggestions for the user.

Resolve each inline thread the fixes addressed, by its `id`: `gt pr review resolve "$PR" <id>` on Forgejo and Gitea; on GitHub, the `resolveReviewThread` GraphQL mutation through `gh api graphql`. Report feedback that can't be resolved automatically.

## 4. Resolve conflicts

When `mergeable` is `false`, merge the actual base:

```bash
git fetch "$BASE_REMOTE" "$BASE"
git merge FETCH_HEAD
```

Resolve each conflict to keep the intent of both sides, and ask the user about any resolution that needs a judgement call. Run the local checks, stage resolved files by explicit path, and push normally; a shared PR branch is never force-pushed.

## 5. Loop and finish

After each push, wait on CI for the pushed commit, then reload the context and repeat steps 3 and 4 for new feedback, failures or conflicts, for at most three rounds:

```bash
node ~/.agents/skills/pr-host/scripts/pr.ts checks "$PR" --wait --sha "$(git rev-parse HEAD)"
```

Once the PR is merge-ready and still a draft, mark it ready (`gh pr ready` / `gt pr ready`) only if that matches the user's intent.

Report failures and fixes, feedback addressed or deferred, conflict resolutions, checks run, and the remaining blocker or the merge-ready head SHA.
