---
name: babysit-pr
description: Reviews a GitHub, Forgejo or Gitea pull request and keeps it merge-ready through CI, feedback and conflicts. Use when a PR was just filed or needs CI, feedback, conflict, or review work.
---

# Babysit a PR

Drive the PR to **merge-ready**, the bar [merge-pr-into-main](../merge-pr-into-main/SKILL.md) merges on. A PR is merge-ready at a given head SHA when it is open and targets the intended base, has no unresolved review blockers or actionable in-scope human feedback, its required checks pass on that SHA, and it has no conflicts.

## 1. Load the PR

Pick the PR and load it through [pr-host](../pr-host/SKILL.md):

```bash
node ~/.agents/skills/pr-host/scripts/pr.ts context "$PR" > .tmp/pr-context.json
```

Set `BASE_REMOTE` and `BASE` from `base.remote` and `base.ref`. Fetch review bodies and top-level comments with the host CLI when you need their text (`gh pr view --json reviews,comments`, `gt pr review list` and `gt pr comment list`).

## 2. Review

On the first round, fetch the base (`git fetch "$BASE_REMOTE" "$BASE"`), then read and follow [review-code](../review-code/SKILL.md) with `FETCH_HEAD` as the fixed point and the PR's linked issue or description as the spec. It posts the findings as a PR comment, each tagged **blocker** or **nit**. For Salesforce changes, read and follow [sf-review-code](../sf-review-code/SKILL.md) instead.

## 3. Fix

Pass the worklist to implement-pr-fixes as a file in `.tmp/` (`node ~/.agents/skills/pr-host/scripts/worklist.ts "$PR" > .tmp/worklist.txt`) rather than pasting it into each subagent prompt.

The worklist is the review's blockers, actionable in-scope human feedback, every entry in `unresolvedThreads`, and every name in `checks.failing`. Hand it to [implement-pr-fixes](../implement-pr-fixes/SKILL.md), which fixes it in the existing branch and environment, reviews its own fixes, gets CI green, and posts the issues-addressed comment. Leave subjective nits and out-of-scope suggestions for the user.

Resolve each inline thread the fixes addressed with `pr.ts resolve <id>... --pr "$PR"`, and report feedback that can't be resolved automatically.

## 4. Resolve conflicts

When `mergeable` is `false`, `git fetch "$BASE_REMOTE" "$BASE" && git merge FETCH_HEAD`. Keep the intent of both sides, ask the user about any resolution that needs a judgement call, run the local checks, stage resolved files by explicit path, and push normally; a shared PR branch is never force-pushed.

## 5. Loop and finish

After each push, wait on CI for the pushed commit with `pr.ts checks "$PR" --wait`, then reload the context and repeat steps 3 and 4 for new feedback, failures or conflicts, for at most three rounds.

Once the PR is merge-ready and still a draft, run `pr.ts ready "$PR"` only if that matches the user's intent.

Report failures and fixes, feedback addressed or deferred, conflict resolutions, checks run, and the remaining blocker or the merge-ready head SHA.
