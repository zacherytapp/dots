# AGENTS.md

## Overview

`.agents/` in the dots repo, stowed to `~/.agents`, holds shared agent skills and hooks. It is no longer a standalone repo. Dev tooling, commands and formatting rules live at the dots repo root (see the root `AGENTS.md`).

## Repository structure

- `skills/` — third-party and local agent skills.
- `.skill-lock.json` — installation receipt for third-party skills currently on disk, not a desired-state manifest. Local skills are intentionally absent. Run the owning installer to create or refresh receipt hashes; the validator only prunes/checks stale entries.
- `hooks/` — accidental-use guardrails for common destructive command forms, environment files, and large writes. They are not a security boundary; see `hooks/README.md`.
- `scripts/validate-skills.ts` — skill validator (TypeScript, run by Node directly), run as `pnpm check:skills` from the repo root.
- `.pi/tasks/` — ignored transient Pi session state.

## Key rules

- Keep skill instructions token-efficient: avoid duplication and filler. Every line must earn its place.
- Follow `write-a-skill` for canonical skill structure, metadata, and references.
- Skills with `disable-model-invocation: true` start only when the user invokes them; the model can't load them through the Skill tool. A skill that builds on one must link its `SKILL.md` and tell the agent to read it, which `check:skills` enforces.
- `CLAUDE.md` is a symlink to this file.
- Don't add a `package.json`, lockfile or formatter config here; use the repo-root tooling.

## Commands

From the dots repo root: `pnpm check:skills`, `pnpm test` (includes the hook behavioral tests), `pnpm lint`, `pnpm format`, or `pnpm check` for everything.

## Local custom skills

This exhaustive list is checked against skill directories not recorded in `.skill-lock.json`:

- `babysit-pr` — keep GitHub, Forgejo and Gitea pull requests merge-ready
- `deslop` — remove AI-generated slop from diffs
- `file-pr` — create clear pull requests with the correct host CLI
- `implement-pr-fixes` — apply PR review feedback
- `merge-pr-into-main` — merge a PR and clean up
- `pr-host` — shared PR host, state, CI and comment operations for GitHub, Forgejo and Gitea (`scripts/pr.ts`)
- `project-cleanup` — test what landed on main, then delete landed branches, worktrees, and temp files
- `review-and-commit` — review changes and create scoped commits
- `review-code` — run Matt Pocock's code-review with a stricter design bar and record the findings on the PR or in `docs/reviews/`
- `review-issue` — review issues/specs for readiness against Matt Pocock's templates
- `sf-docs` — retrieve official Salesforce documentation
- `sf-implement` — implement Salesforce work
- `sf-logs-debug` — diagnose Salesforce debug logs
- `sf-org-manage` — create, snapshot, and open Salesforce orgs
- `sf-quality-gate` — final read-only Salesforce deploy-readiness verdict
- `sf-review-code` — review Salesforce code
- `sf-review-issue` — review Salesforce issues/specs
- `sf-scratch-org-cleanup` — prune scratch orgs
- `test-prune` — prune, consolidate, and speed up test suites with scout and refactorer subagents
- `triage-decisions` — triage open issues, settle their decisions with the user, and consolidate them into agent-ready briefs
