---
name: merge-pr-into-main
description: Merge an open pull request into the default branch, clean up its branch, and reconcile linked issues. Use when the user asks to merge or finalize a PR.
disable-model-invocation: true
user-invocable: true
---

# Merge PR Into Main

Merge the selected PR autonomously. Never create a PR, bypass repository protections, move the user from a worktree, or touch unrelated changes. Ask only at the decision points below.

## Select and inspect

1. Resolve the target from an explicit PR argument, then session context, then the current branch. Never silently choose the first PR in a list.
2. Load it once through [pr-host](../pr-host/SKILL.md), which picks the host CLI and stops with exit 4 when it has no login for the host:

   ```bash
   node ~/.agents/skills/pr-host/scripts/pr.ts context "$PR" > .tmp/merge-context.json
   ```

   Record `url`, `base.repo` and `base.ref`, `head.repo`, `head.ref` and `head.remote`, and `head.sha` as `HEAD_SHA`. The context already holds the state, checks, threads and linked issues; skip re-reading them through MCP or `pr view`. When `base.remote` and `head.remote` are both `null`, the checkout matches neither repository: operate remotely and skip local cleanup.

3. Confirm `base.ref` is the repository's default branch (`gh repo view --json defaultBranchRef`, `gt repo view --json default_branch`) and `head.ref` is not.
4. Inspect `git status --short` and `git worktree list --porcelain`. Leave unrelated changes and all worktrees untouched.

## Validate and merge

Merge only a PR that is **merge-ready as defined in [babysit-pr](../babysit-pr/SKILL.md), at `HEAD_SHA`**, with its review requirements met. When it is not, hand it to `babysit-pr`, then reload the context and record the new `HEAD_SHA`.

Choose the merge method from project docs, then PR history, then the host default. Do not ask about method. Both CLIs refuse to merge if the head moved past the SHA you validated:

```bash
gh pr merge "$PR" --squash --match-head-commit "$HEAD_SHA"         # or --merge/--rebase
gt pr merge "$PR" --squash --match-head-commit "$HEAD_SHA" --yes   # exits 6 if the head moved
```

On exit 6 or a head-mismatch error, reload the context and validate again. Wait for any merge queue, then confirm the merged state and merge commit with `pr.ts context` before cleanup.

## Clean up

- **Remote branch:** delete it through the host using only the recorded `head.repo` and `head.ref`, never a remote inferred from the branch name. When deletion is unauthorized or protected, leave it and report why.
- **Local branch:** delete only when its tip equals `HEAD_SHA`, it tracks `head.remote`/`head.ref`, and no worktree has it checked out. Otherwise leave it and report why.
- **Issues:** take them from the context's `linkedIssues`, which the host links or the PR body references. Each entry has `closes` and `state`; reload the context after merging to see which the host closed. Close a still-open `closes: true` issue once this PR completes its documented scope (`gh issue close`, `gt issue close`); if partial, comment with what landed and what remains. Leave `closes: false` references unless the PR clearly finishes them, and leave unrelated issues untouched.

## Ask only when

- The target is missing or ambiguous, the base is not the default branch, or the head is the default branch.
- The PR is a draft without explicit merge instruction, or a required gate remains blocked after `babysit-pr`.
- A conflict, review request, or issue-completion decision is semantic or unclear.
- Credentials or host support are missing, or local changes cannot be avoided safely.

## Report

Report the PR and head → base, method and merge SHA, validation or conflict work, remote/local branch disposition, issues closed or updated, and remaining follow-ups.
