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

The Matt Pocock skills and adaptations carry the [upstream MIT license](LICENSE.mattpocock).

## Local custom skills

This exhaustive list is checked against skill directories not recorded in `.skill-lock.json`:

- `babysit-pr` — keep GitHub and Forgejo pull requests merge-ready
- `document` — record decisions as ADRs, write docs that explain why, and detect doc drift from git history (slimmed from addyosmani/agent-skills `documentation-and-adrs`)
- `file-pr` — create clear pull requests on GitHub or Forgejo
- `fix-pr` — triage PR feedback, fix it with `implement`, update the PR and drive CI to green; `scripts/feedback.ts` lists open threads and failing checks and replies to and resolves threads
- `handoff` — start a new T3 Code thread, Orca chat or background session in Claude Code, OpenCode or Pi
- `implement` — build a spec, tickets or task list in thin, verifiable slices through subagents
- `interview-me` — interview the user in rounds over a design tree of decisions until every branch is settled
- `interview-with-ui` — run the `interview-me` interview on a local browser page (`scripts/interview.ts`)
- `merge-pr` — merge a PR and clean up
- `retro` — suggest improvements based on a coding session (adapted from mattpocock/skills)
- `review-code` — review a diff, branch or PR on five axes and report blocker/nit findings, posting them on the PR when there is one and re-reviewing only commits since your last review; `REFERENCE.md` holds sizing, description, dependency and etiquette policy, and `scripts/review.ts` (with `scripts/host.ts`, shared with `fix-pr`) finds the last reviewed commit and posts reviews through `gh` or `gt`
- `secure-and-harden` — threat-model, then harden code that handles untrusted input, auth, secrets, personal data, dependencies or LLM output
- `simplify` — simplify working code for clarity while preserving exact behavior (slimmed from addyosmani/agent-skills `code-simplification`)
- `tdd` — test changes with red-green-refactor (condensed from [Addy Osmani’s test-driven-development](https://github.com/addyosmani/agent-skills/blob/main/skills/test-driven-development/SKILL.md))
- `to-spec` — synthesize the conversation into a versioned spec, then offer `to-tasks` via a subagent (slimmed from mattpocock/skills `to-spec`)
- `to-tasks` — break a spec or clear requirements into ordered, implementable tasks
- `triage` — classify issues and external PRs and write agent briefs using the shared interview workflow (adapted from mattpocock/skills)
