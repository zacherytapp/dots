# Project conventions

## Files

Under `~/Projects` or `~/projects`, except `dots`, put notes, plans, specs and reports in `docs/`, reusable helpers in `scripts/`, and scratch scripts, logs and command output in the project's git-ignored `.tmp/`. Use `.tmp/` instead of system temp directories, including for redirects and heredocs. Keep the root clear except for standard files such as README, LICENSE, agent instructions, glossaries, manifests, configs and entrypoints.

## Worktrees and delegation

In `~/Projects/dots`, work directly on `main` without branches or worktrees. Elsewhere, isolate parallel work in separate checkouts. Run `git worktree list` first. Use the existing checkout for a branch; for a new one run `git worktree add --no-track -b <branch> .worktrees/<name> <base>` from the repo root. This avoids tracking the base with `push.default=upstream`. When asked to publish, use `git push -u origin <branch>`.

Before editing a worktree, run `git rev-parse --git-path info/exclude` and add `.claude-session` to the file it names if missing. Read the claim in the worktree root. A different owner's claim under two hours old means use another checkout or ask the user. Ask about malformed claims. For an absent, stale (at least two hours old) or own claim, write two lines to `.claude-session`: `$PI_SESSION_ID` (or a unique dispatcher-assigned name) and the output of `date -u +%FT%TZ`. Recheck ownership and refresh hourly. Remove only your own claim when finished. Keep this filename for Claude and `project-cleanup` compatibility.

When delegating, fetch the spec and tickets once. Save them as `.tmp/spec-<n>/spec.md` and `ticket-<n>.md` alongside it. Give each subagent absolute paths, the worktree to claim and the project's touch-points doc if present (authcore: `docs/agents/touch-points.md`). Subagents read these files rather than re-fetching.

## Library documentation

Use Context7 via `mcp` for library docs. Unless given an exact `/org/project` ID, call `resolve-library-id` with the library name and user's question. Prefer exact names, relevant descriptions, strong snippet coverage, High or Medium source reputation and higher benchmarks. Retry alternate names or phrasing for poor matches. Select a version-specific ID when requested. Call `query-docs` with that ID and the full question, then answer from the retrieved docs.
