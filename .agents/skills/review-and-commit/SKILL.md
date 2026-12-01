---
name: review-and-commit
description: Reviews pending changes and autonomously creates project-appropriate commits scoped to the current directory. Use when the user wants a pre-commit review or asks to review and commit, optionally with branch, issue, scope, or message context.
disable-model-invocation: true
---

# Review and Commit

An invocation authorizes the commit: review the changes under the current directory and commit them without asking for routine approval of the message, files or split. When nothing in scope changed, say so and stop.

## Review

Read `git status`, the in-scope `git diff` and `git diff --staged`, `git log -n 10 --oneline`, and the repository's commit instructions and tooling. Before staging, look for secrets or sensitive `.env*` files, debug leftovers, generated or editor artifacts, broad formatting noise, and unrelated or unexplained behavior changes. Leave out-of-scope paths, including pre-staged ones, out of the commit and report them.

Run the checks the repository requires, in proportion to the change. Fix related mechanical failures, hook failures included, and rerun them.

## Convention

Follow, in order: documented rules (`AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `.gitmessage`, commit templates); enforced rules (commitlint, hooks, release tooling, CI); consistent recent history; else the fallback below.

### Conventional Commits fallback

`<type>(<scope>): <subject>` per Conventional Commits 1.0.0: a type such as `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`, `build` or `ci`, a scope when evident, and an imperative subject of at most 50 characters without a trailing period. A body, wrapped at 72, explains why only when that helps; add footers only when connected or required.

## Commit

Stage reviewed in-scope files by explicit path. Split into several commits, in dependency order, only when the boundaries are unambiguous. Never amend, switch branches, push or pass `--no-verify` unless asked.

Ask one focused question only when conventions conflict in a way that changes the commit, scope or split boundaries can't be inferred, a likely secret or unexplained destructive change makes inclusion unsafe, or a failure needs a non-mechanical fix.

Report each commit's hash and subject, the checks run, and any files left uncommitted.
