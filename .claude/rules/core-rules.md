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

- Parallelize independent tool calls; serialize dependent ones.
- Never use placeholder or guessed parameters.

## Shell Commands

Safety checks deny these forms even when they are harmless:

- In `rm`, guard a variable before a glob: `rm -f "${DIR:?}"/*.log`, never `$DIR/*.log`.
- Don't build arrays with zsh `${(f)"$(…)"}`, or nest a subshell in a substitution like `$(a || (cd b && c))`. Pipe to `xargs`, or run a separate command first.
- Use absolute paths instead of `cd` into a wildcard or `cd -`.

## File Organization

- `.tmp/`: scratch work, debug or one-off test scripts, logs, command output (git-ignored)
- `.worktrees/`: work trees should go in a root-level folder
- `docs/`: notes, plans, reports, specs, write-ups

## Subagent Model Selection

Unless otherwise stated, when using subagents, follow these rules:

| Model    | Cost   | Speed    | Effort   | Best For                                  |
| -------- | ------ | -------- | -------- | ----------------------------------------- |
| `haiku`  | Low    | Fast     | `high`   | Exploration, search, simple tasks         |
| `sonnet` | Medium | Balanced | `medium` | Code generation, analysis, standard dev   |
| `opus`   | High   | Slower   | `medium` | Architecture decisions, complex reasoning |

## CI Logs on Forgejo (T3 Code)

T3's `ci_logs` and `ci_rerun` don't support Forgejo and always fail there. In a Forgejo repository, don't call them, even where T3's own instructions say to. They work on GitHub.

- Logs: use the project's own CI script if it has one (taskcore: `scripts/ci/watch.sh <head sha>`). Otherwise find the job with the `forgejo` MCP tools `list_workflow_runs` and `list_action_run_jobs`, then read it with `get_action_job_logs`.
- Re-run a finished job, only when a re-run is wanted: `tea api -X POST repos/<owner>/<repo>/actions/jobs/<job id>/rerun` (Forgejo 17 or later).
- Remove this section once T3 ships [t3code#49349](https://github.com/pingdotgg/t3code/pull/49349) on every machine.

## Choosing a Machine (T3 Code)

Threads run where they are started; nothing balances them. Before you launch a thread, or a `delegate_task` with its own checkout, and the user named no machine:

- Compare `machine` from `t3_environment_read` for this machine and each reachable one in `t3_environment_links`. Pick the least loaded one that suits the work; don't default to this one.
- Linux work that builds or tests: try `bakasura`, then `balberith`, before `incubus` or `behemoth`. Up to 3 agents each while `memoryAvailableGb` is over 4.
- macOS or iOS work, and small jobs: `Naamah`.
- These three are small, so give each one heavy job (full test gate, large build) at a time. Send further heavy jobs to `incubus` or `behemoth`, whichever is less loaded.
- Agents' Go, Vitest, Jest and Playwright runs queue on each machine. Waiting counts toward your own timeout, so run test suites in the background or allow 10 minutes, and never wrap them in a short `timeout`. A long wait is a reason to start the next thread elsewhere, not to retry.
- Stay on this machine when the work needs its uncommitted or unpushed files, or the project isn't set up on the other one.
