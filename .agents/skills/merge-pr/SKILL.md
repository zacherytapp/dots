---
name: merge-pr
description: Merge an open pull request into the default branch, clean up its branch, and reconcile linked issues. Use when the user asks to merge or finalize a PR.
disable-model-invocation: true
---

# Merge PR

Merge the selected PR autonomously. Never create a PR, bypass repository protections, move the user from a worktree, or touch unrelated changes or worktrees. Ask only when the base is not the default branch or the head is; the PR is a draft without an explicit merge instruction; a gate (failing or pending checks, unmet reviews, conflicts) blocks the merge; or a conflict, review request or issue-completion decision is a judgement call.

Prefer the base host’s MCP for PRs, merges and issues (`github` or `forgejo` as `zakk`). Use the CLI examples only when MCP is unavailable or lacks a required operation, including pinning the merge to the expected SHA. Verify the account and check merge status before retrying.

## Select and inspect

1. Pick the PR and load its base, head, state and linked issues: `gh pr view <pr> --json number,state,isDraft,baseRefName,headRefName,headRefOid,closingIssuesReferences`, or `tea pr view <pr> --json number,state,draft,base,head,head_sha,body` and the closing keywords (`Closes #n`) in its body. Record the head SHA as `HEAD_SHA`. When no local remote matches the base or head repository, operate remotely and skip local cleanup.
2. Confirm the base is the default branch and the head is not.
3. Inspect `git status --short` and `git worktree list --porcelain`.

Before deleting any local branch or worktree later, check that its work landed: `git merge-base --is-ancestor <tip> <base>` succeeds, `git cherry <base> <tip>` shows no `+`, or this PR merged that tip. Otherwise show `git log --oneline <base>..<tip>` and keep it unless the user accepts the loss. Keep a worktree whose `.claude-session` claim belongs to another session and is under two hours old, and ask about a malformed claim.

## Validate and merge

Read the Merge-ready section of [babysit-pr](../babysit-pr/SKILL.md#merge-ready) and merge only a PR that meets it at `HEAD_SHA`. When it does not, stop and report what blocks it.

Choose `METHOD` (`squash`, `merge` or `rebase`) from project docs, then PR history, then the host default, without asking. Merge pinned to `HEAD_SHA`, leaving local branches for the cleanup below, then delete the remote head branch with `git push <head-remote> --delete <branch>`:

```bash
gh pr merge <pr> --<METHOD> --match-head-commit "$HEAD_SHA"
tea pr merge <pr> --method <METHOD> --match-head-commit "$HEAD_SHA"
```

If the head moved, reload and validate again. Wait for any merge queue, then reload the PR to confirm it merged (`gh pr view <pr> --json state,mergeCommit` or `tea pr view <pr> --json state,merged,merge_commit_sha`) before local cleanup.

## Clean up

- **Remote branch:** when it could not be deleted, leave it and report why.
- **Local branch:** delete only when its tip equals `HEAD_SHA`, it tracks the PR's head branch, and no worktree has it checked out. Otherwise leave it and report why.
- **Temporary artifacts:** remove only disposable files created for this PR, such as scratch files, one-off debug logs and test binaries. Keep session data, regular logs and anything of uncertain value.
- **Issues:** take them from the PR's linked issues. Close a still-open issue the PR says it closes once this PR completes its documented scope (`gh issue close <n> --comment <text>` or `tea issue close <n> --comment <text>`); if partial, comment with what landed and what remains (`gh issue comment` or `tea issue comment`). Leave other references unless the PR clearly finishes them.

## Report

Report the PR and head → base, method and merge SHA, validation or conflict work, remote/local branch disposition, issues closed or updated, and remaining follow-ups.
