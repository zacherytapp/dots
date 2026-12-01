# Worktrees and subagent handoffs

Applies to any session that creates a worktree or dispatches subagents.

## Create without upstream tracking

```bash
git worktree add --no-track -b <branch> .worktrees/<name> <base>
```

The first `git push -u origin <branch>` then tracks the same-named remote branch. A branch cut from `origin/main` without `--no-track` tracks it, and `push.default=upstream` pushes it to `main`. Run `git worktree list` first: a branch that already has a checkout is worked in there.

## Claim before editing

A worktree is claimed through `.claude-session` in its root: line 1 the session id (`$CLAUDE_SESSION_ID`, else the name the dispatcher gave you), line 2 an ISO UTC timestamp. Run this before the first edit, and again every hour of long work to refresh it:

```bash
git rev-parse --git-path info/exclude | xargs -I{} sh -c 'grep -qx .claude-session {} || echo .claude-session >> {}'
cat .claude-session 2>/dev/null
```

- A claim by another session younger than 2 hours means the worktree is taken: use another worktree or ask the user.
- Otherwise write your id and `date -u +%FT%TZ` into the file.
- Delete the file when the work ends; project-cleanup treats a claim older than 2 hours as stale.

The exclude entry keeps the claim file out of `git status` in every worktree of the repository, and out of commits.

## Hand subagents the spec, not a fetch

An orchestrator fetches the spec and each ticket once and writes them to the project scratch directory (`.tmp/spec-<n>/spec.md`, `ticket-<n>.md`). Subagent prompts name those paths, the worktree to claim, and the project's touch-points doc if it has one (authcore: `docs/agents/touch-points.md`); subagents do not re-fetch from the tracker.
