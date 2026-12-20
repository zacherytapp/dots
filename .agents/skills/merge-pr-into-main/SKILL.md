---
name: merge-pr-into-main
description: Merge an open pull request into the default branch, clean up its branch, and reconcile linked issues. Use when the user asks to merge or finalize a PR.
disable-model-invocation: true
user-invocable: true
---

# Merge PR Into Main

Merge the selected PR autonomously. Never create a PR, bypass repository protections, move the user from a worktree, or touch unrelated changes or worktrees. Ask only when the base is not the default branch or the head is; the PR is a draft without an explicit merge instruction; a gate stays blocked after `babysit-pr`; or a conflict, review request or issue-completion decision is a judgement call.

## Select and inspect

1. Pick the PR and load it through [pr-host](../pr-host/SKILL.md):

   ```bash
   node ~/.agents/skills/pr-host/scripts/pr.ts context "$PR" > .tmp/merge-context.json
   ```

   Record `head.sha` as `HEAD_SHA`. When `base.remote` and `head.remote` are both `null`, the checkout matches neither repository: operate remotely and skip local cleanup.

2. Confirm `base.isDefault` is true and `head.ref` is not the default branch.
3. Inspect `git status --short` and `git worktree list --porcelain`.

Before deleting any local branch or worktree later, check that its work landed: `git merge-base --is-ancestor <tip> <base>` succeeds, `git cherry <base> <tip>` shows no `+`, or this PR merged that tip. Otherwise show `git log --oneline <base>..<tip>` and keep it unless the user accepts the loss. Keep a worktree whose `.claude-session` claim belongs to another session and is under two hours old, and ask about a malformed claim.

## Validate and merge

Merge only a PR that is **merge-ready as defined in [babysit-pr](../babysit-pr/SKILL.md), at `HEAD_SHA`**, with its review requirements met. When it is not, hand it to `babysit-pr`, then reload the context and record the new `HEAD_SHA`.

Choose `METHOD` (`squash`, `merge` or `rebase`) from project docs, then PR history, then the host default, without asking. Merge and delete the remote head branch in one step:

```bash
node ~/.agents/skills/pr-host/scripts/pr.ts merge "$PR" --method "$METHOD" --sha "$HEAD_SHA" --delete-branch
```

On exit 6 the head moved: reload the context and validate again. Wait for any merge queue, then confirm the merged state with `pr.ts context` before local cleanup.

## Clean up

- **Remote branch:** when `branchDeleted` is `false`, leave it and report the `reason`.
- **Local branch:** delete only when its tip equals `HEAD_SHA`, it tracks `head.remote`/`head.ref`, and no worktree has it checked out. Otherwise leave it and report why.
- **Issues:** take them from the reloaded context's `linkedIssues`. Close a still-open `closes: true` issue once this PR completes its documented scope (`gh issue close`, `gt issue close`); if partial, comment with what landed and what remains. Leave `closes: false` references unless the PR clearly finishes them.

## Report

Report the PR and head → base, method and merge SHA, validation or conflict work, remote/local branch disposition, issues closed or updated, and remaining follow-ups.
