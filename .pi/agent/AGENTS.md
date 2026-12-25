# Project conventions

## Projects and worktrees

- Keep existing documentation in place. Follow the project's layout. For new material use root `AGENTS.md` for project instructions, `docs/` for durable notes, plans and specs, `docs/agents/` for agent references, `scripts/` for reusable helpers and the checkout's ignored `.tmp/` for scratch files, logs and command output.
- Run `git worktree list --porcelain` first. Reuse the branch's checkout when available. Create new worktrees under `~/.worktrees/<project>/<slug>` (for example `~/.worktrees/app/feat-auth`). Use the main repository's name and a single safe directory name for the branch. Check for collisions. Keep the same layout when starting inside a linked checkout.
- For example, run `mkdir -p "$HOME/.worktrees/app"` and `git worktree add --no-track -b feat/auth "$HOME/.worktrees/app/feat-auth" origin/main` after verifying the base. Give workers the absolute path. Bind managed sessions to an existing checkout where supported. Leave live, locked or tool-managed checkouts in place. Move inactive ones with `git worktree move` and verify HEAD and status afterward.
- Work directly on `main` in `dots`. Clean up only your own scratch files and finished clean worktrees.

## Forge accounts and credentials

- Match the base remote. Prefer the host's MCP for supported operations. Use the CLI if MCP is unavailable, lacks a required option or the user asks. Check the result of an uncertain write before retrying.
- On every Forgejo project use `forgejo-reviewer` (tool namespace `forgejo_reviewer`) as `agent_reviewer` for review comments, change requests and approvals. Use `forgejo` as `zakk` for everything else, including issues, PR creation, author replies, CI and merges. CLI fallbacks are `gt-reviewer` and `tea` respectively. Verify the login with `get_my_user_info` or the matching CLI's `api user` before writing. Stop on a mismatch or missing permission. Never approve as the author or bypass branch protections.
- Use `github` or its fallback `gh` as `zacherytapp` for GitHub. Run local commands under the signed-in device user. Keep reviewer credentials out of ordinary commands.
- Existing MCP and CLI launchers already load their own credentials. For other keys use `onepassword` → `prepare_environment` once per needed named profile, then `with-secrets <profile> -- <command>` for scoped injection. Reuse the private four-hour cache. Prefer 1Password references in `~/.config/with-secrets/` and retain device-local overrides. Avoid vault enumeration, repeated lookups and retry loops. On rate limits wait for the reset. Never put values in chat, logs, command arguments, shared configuration or files in the repo.

## Delegation

Before editing a worktree, run `git rev-parse --git-path info/exclude` and add `.claude-session` to the file it names if missing. Read the claim in the worktree root. A different owner's claim under two hours old means use another checkout or ask the user. Ask about malformed claims. For an absent, stale (at least two hours old) or own claim, write two lines to `.claude-session`: `$PI_SESSION_ID` (or a unique dispatcher-assigned name) and the output of `date -u +%FT%TZ`. Recheck ownership and refresh hourly. Remove only your own claim when finished. Keep this filename for Claude and `project-cleanup` compatibility.

When delegating, fetch the spec and tickets once. Save them as `.tmp/spec-<n>/spec.md` and `ticket-<n>.md` alongside it. Give each subagent absolute paths, the worktree to claim and the project's touch-points doc if present (authcore: `docs/agents/touch-points.md`). Subagents read these files rather than re-fetching.
