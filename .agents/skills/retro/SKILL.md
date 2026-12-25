---
name: retro
description: Recommends improvements to the coding agent's environment. Use when the user asks for a session retrospective.
disable-model-invocation: true
---

# Retro

Read primary sources for the requested session (default to the current one), searching local session logs as needed. Inspect project instructions, docs, tooling and skills. Follow existing project conventions wherever they apply.

## What to look for

- **Navigation.** Where did discovery stall? Suggest a pointer to the hard-to-find file or an explanation of a hidden dependency.
- **Automated checks.** Trace lint, type checks, tests and filesystem checks through build scripts, pre-commit hooks and CI. Flag preventable mistakes, broken or unwired checks, missing lint coverage and repos with neither pre-commit nor CI checks. Prefer repairing an existing check over duplicating it.
- **Coding standards.** For mistakes review missed, classify the rule first. Always enforce mechanical rules (syntax, banned APIs, imports, file locations) with the cheapest deterministic check in the project's linter, pre-commit hooks or CI. Recommend adding, clarifying or removing reviewer guidance for judgment calls such as cross-file consistency.
- **Steering files.** Inspect project and global `AGENTS.md` and `CLAUDE.md` for bloat. Flag instructions that never change behavior. Move rules into checks or review standards. Keep always-loaded guidance sparse, mostly navigation links.
- **Skills.** Review both project-local and global skills for gaps or outdated guidance. Recommend specific edits for project workflows locally and reusable improvements globally. Use skills for user-invoked commands or discoverable references, keeping their always-visible descriptions concise.
- **Tool economy.** Identify expensive calls and token-heavy CLI or MCP output. Suggest a cheaper way to get the same evidence.
- **Information access.** Identify missing evidence and how to expose it, such as capturing dev-server logs or granting read-only service access.

## Where guidance belongs

Implementation already carries exploration, coding and debugging context. Give the reviewer, who starts with the diff, responsibility for enforcing standards. Reserve `CODING_STANDARDS.md` for review-time judgment calls. If it exceeds 1,000 lines, link out to supporting docs.

Reuse existing docs and link to them where needed. Where the project has no convention, propose a `docs/` directory with relevant references directly at its root, such as `GLOSSARY.md`, `CONVENTIONS.md`, `SECURITY.md`, `DESIGN.md` and `PRODUCT.md`. Link each from the project's `AGENTS.md`.

## Report

Present concise recommendations in descending severity. For each, name the triggering situation, the file, skill or tool affected and the smallest useful change.
