# AGENTS.md

## Overview

`.agents/` in the dots repo, stowed to `~/.agents`, holds shared agent skills and hooks. Dev tooling, commands and formatting rules live at the dots repo root.

## Repository structure

- `skills/` — third-party and local agent skills.
- `.skill-lock.json` — installation receipt for third-party skills currently on disk, not a desired-state manifest. Local skills are intentionally absent. Run the owning installer to create or refresh receipt hashes; the validator only prunes/checks stale entries.
- `hooks/` — accidental-use guardrails for common destructive command forms, environment files, and large writes. They are not a security boundary; see `hooks/README.md`.
- `scripts/validate-skills.ts` — skill validator, run as `pnpm check:skills` from the repo root. It also checks any Claude-only skills that live as real directories in `../.claude/skills/`.

## Key rules

- Keep skill instructions token-efficient: avoid duplication and filler. Every line must earn its place.
- Follow `write-a-skill` for canonical skill structure, metadata, and references.
- Skills with `disable-model-invocation: true` start only when the user invokes them; the model can't load them through the Skill tool. A skill that builds on one must link its `SKILL.md` and tell the agent to read it, which `check:skills` enforces.
- `CLAUDE.md` is a symlink to this file.
- Don't add a `package.json`, lockfile or formatter config here; use the repo-root tooling.

## Local custom skills

This exhaustive list is checked against skill directories not recorded in `.skill-lock.json`:

- `babysit-pr` — keep GitHub, Forgejo and Gitea pull requests merge-ready
- `file-pr` — create clear pull requests with the correct host CLI
- `handoff` — hand the conversation to a fresh background agent in Claude Code, OpenCode or Pi
- `incremental-implementation` — deliver changes in thin, verifiable slices
- `interview-me` — interview the user in rounds over a design tree of decisions until every branch is settled
- `interview-with-ui` — run the `interview-me` interview on a local browser page (`scripts/interview.ts`)
- `merge-pr-into-main` — merge a PR and clean up
- `pr-host` — shared PR host, state, CI and comment operations for GitHub, Forgejo and Gitea (`scripts/pr.ts`)
- `review-and-commit` — review changes and create scoped commits
- `review-code` — review a diff, branch or PR on five axes and report blocker/nit findings, posting them on the PR when there is one
- `secure-and-harden` — threat-model, then harden code that handles untrusted input, auth, secrets, personal data, dependencies or LLM output
- `to-tasks` — break a spec or clear requirements into ordered, implementable tasks
