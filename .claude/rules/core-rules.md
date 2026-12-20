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
