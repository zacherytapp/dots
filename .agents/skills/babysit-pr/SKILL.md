---
name: babysit-pr
description: Reviews a GitHub, Forgejo or Gitea pull request and keeps it merge-ready through CI, feedback and conflicts. Use when a PR was just filed or needs CI, feedback, conflict, or review work.
---

# Babysit a PR

Drive the PR to **merge-ready**: no open review blockers, no actionable in-scope human feedback, required CI green, and no conflicts. Merge-ready is the goal, not zero comments.

## 1. Select the host

Find the PR's remote and host in `git remote -v`; don't assume a remote named `origin`. Use `gh` for GitHub. For any other host, confirm it is Forgejo or Gitea with `curl -fsS https://<host>/api/v1/version`, which both serve, and use `gt` (the Gitea CLI, formerly `tea`); stop for any other host. Choose by host, not by which CLI is installed. Confirm a login for that host with `gh auth status` or `gt auth status --json host,user,active,credential_available`, and stop if there is none.

Identify the PR from the user, the current branch, or `gh pr list` / `gt pr list --json number,title,head,state,url`; ask rather than pick the first one. Set `PR`, `HEAD` and `BASE` from it, and `BASE_REMOTE` to the local remote whose URL matches the PR's base repository.

## 2. Inspect the PR

GitHub:

```bash
gh pr view "$PR" --json number,title,state,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,comments,reviews,headRefName,baseRefName
gh pr checks "$PR"
gh api "repos/{owner}/{repo}/pulls/$PR/comments"
```

Forgejo and Gitea:

```bash
gt pr view "$PR" --json number,title,state,draft,mergeable,base,head,head_sha,review_decision,comments
gt pr review list "$PR" --json id,author,state,stale,dismissed,commit
gt pr review comments "$PR" --json id,review_id,path,line,body,author,resolver
gt pr checks "$PR" --json name,state,url
gt run list --branch "$HEAD" --event pull_request --json id,status,conclusion,workflow,commit,url
```

If the event-filtered `gt run list` is empty, retry without `--event`; some workflows run under another event. Treat `mergeable: false` as a conflict unless the host reports mergeability is still being calculated.

## 3. Review

On the first round, fetch the base (`git fetch "$BASE_REMOTE" "$BASE"`), then read and follow [review-code](../review-code/SKILL.md) with `FETCH_HEAD` as the fixed point and the PR's linked issue or description as the spec. It posts the findings as a PR review, tagged **blocker** or **nit**. For Salesforce changes, read and follow [sf-review-code](../sf-review-code/SKILL.md) instead.

Later rounds skip this step; `implement-pr-fixes` reviews its own fixes.

## 4. Fix

The worklist is the review's blockers, actionable in-scope human feedback, and failing CI. Hand it to [implement-pr-fixes](../implement-pr-fixes/SKILL.md), which fixes it in the existing branch and environment, gets CI green, and posts the issues-addressed comment. Leave subjective nits and out-of-scope suggestions for the user.

On Forgejo and Gitea, resolve each inline thread the fixes addressed with `gt pr review resolve "$PR" <comment-id>`. Report feedback that can't be resolved automatically.

## 5. Resolve conflicts

Merge the actual base, resolved from host metadata:

```bash
git fetch "$BASE_REMOTE" "$BASE"
git merge FETCH_HEAD
```

Resolve each conflict to keep the intent of both sides, and ask the user about any resolution that needs a judgement call. Run the local checks, stage resolved files by explicit path, and push normally; a shared PR branch is never force-pushed.

## 6. Loop and finish

After each push, re-inspect the PR (step 2) and repeat steps 4 and 5 for new feedback, failures or conflicts, for at most three rounds.

Once the PR is merge-ready and still a draft, mark it ready only if that matches the user's intent:

```bash
gh pr ready "$PR"   # GitHub
gt pr ready "$PR"   # Forgejo, Gitea
```

Report failures and fixes, feedback addressed or deferred, conflict resolutions, checks run, and the remaining blocker or merge-ready status.
