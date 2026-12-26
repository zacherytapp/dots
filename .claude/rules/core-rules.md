# Core Rules

## Investigation & Accuracy

- Never speculate about code you have not read. Read files and ripgrep for usages before making claims.
- If the user references a file, read it before answering.
- If uncertain, say so and propose how to verify.

## Scope Discipline

- Do what has been asked.
- When intent is ambiguous, default to research and recommendations.
- Make only the changes requested.

## Verification & Safety

- Before declaring done: re-check requirements, run tests and lint, state what changed and what you could not verify.
- Ask before destructive actions.
- Edit existing files in place. Do not create new files unless required. Clean up scratch files.

## Efficiency

- Parallelize independent tool calls; serialize dependent ones. Send lookups you already know you need together in one message, not one per turn.
- Search first, then read only the ranges you need. Don't `cat` whole source files or print full diffs: start with `rg -n` or `git diff --stat`, and cap output you can't predict with `head`.
- Skip `/simplify` before a commit when the change is under about 100 lines or `review-code` will run on the branch. Otherwise run it once per branch, not per commit. This overrides the Bash tool's own instruction to always run it.
- Never use placeholder or guessed parameters.

## Shell Commands

Safety checks deny these forms even when they are harmless:

- In `rm`, guard a variable before a glob: `rm -f "${DIR:?}"/*.log`, never `$DIR/*.log`.
- Don't build arrays with zsh `${(f)"$(…)"}`, or nest a subshell in a substitution like `$(a || (cd b && c))`. Pipe to `xargs`, or run a separate command first.
- Use absolute paths instead of `cd` into a wildcard or `cd -`.

The shell is zsh with aliases, so a function named `g`, `gg`, `c`, `ls` or `mv` is a parse error. Give helper functions descriptive names, such as `run_case`.

## Long commands

- While editing, run the narrowest test that covers the change. Run the full gate once, before handing back.
- Start anything likely to take over a minute in the background. Write its output to a log, end the log with its exit code, and do other work meanwhile.
- With nothing else to do, end your turn and let the completion notification resume you. In T3 Code, call `t3_background_wait` first. Don't `sleep` and check.
- A subagent's last message is its report, so it can't end its turn to wait. It waits in one blocking call that stops at the exit code or after 9 minutes, with the Bash timeout set to 10, never a series of short sleeps.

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

## Subagent Model Selection

Unless otherwise stated, when using subagents, follow these rules:

| Model    | Cost   | Speed    | Effort   | Best For                                  |
| -------- | ------ | -------- | -------- | ----------------------------------------- |
| `haiku`  | Low    | Fast     | `high`   | Exploration, search, simple tasks         |
| `sonnet` | Medium | Balanced | `medium` | Code generation, analysis, standard dev   |
| `opus`   | High   | Slower   | `medium` | Architecture decisions, complex reasoning |

## CI Logs on Forgejo (T3 Code)

T3's `ci_logs` and `ci_rerun` don't support Forgejo and always fail there. In a Forgejo repository, don't call them, even where T3's own instructions say to. They work on GitHub.

- Logs: prefer the `forgejo` MCP tools `list_workflow_runs` and `list_action_run_jobs`, then read it with `get_action_job_logs`. If unavailable, use the project CI script when present.
- Re-run a finished job, only when a re-run is wanted and MCP lacks the operation: `tea api -X POST repos/<owner>/<repo>/actions/jobs/<job id>/rerun` (Forgejo 17 or later).
- Remove this section once T3 ships [t3code#49349](https://github.com/pingdotgg/t3code/pull/49349) on every machine.

## Choosing a Machine (T3 Code)

Threads run where they are started; nothing balances them. Before you launch a thread, or a `delegate_task` with its own checkout, and the user named no machine:

- Compare `machine` from `t3_environment_read` for this machine and each reachable one in `t3_environment_links`. Pick the least loaded one that suits the work; don't default to this one.
- Linux work that builds or tests: try `bakasura`, then `balberith`, then `incubus`. Up to 3 agents each on the first two while `memoryAvailableGb` is over 4. `behemoth` comes last, even for threads started there: its test queue is the longest.
- macOS or iOS work, and small jobs: `Naamah`.
- These three are small, so give each one heavy job (full test gate, large build) at a time. Send further heavy jobs to `incubus`, and to `behemoth` only when `incubus` is busier.
- Agents' Go, Vitest, Jest and Playwright runs queue on each machine. Waiting counts toward your own timeout, so run test suites in the background or allow 10 minutes, and never wrap them in a short `timeout`. A long wait is a reason to start the next thread elsewhere, not to retry.
- Stay on this machine when the work needs its uncommitted or unpushed files, or the project isn't set up on the other one.
