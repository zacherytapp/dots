---
name: review-issue
description: Reviews issues, specs, and tickets for necessity, consistency with the project, and implementation readiness. Use when the user wants a spec or ticket checked before implementation.
disable-model-invocation: true
---

# Review Issues and Specs

Workflow: Matt Pocock's `to-spec` / `to-tickets` → **`review-issue`** → `implement-spec`.

## Goal

Decide whether each work item is needed, consistent with the current project, and implementable without guessing. This is requirements and design review; PR review belongs to `review-code`. Project goals and standards supersede this skill.

Apply [design-standards.md](design-standards.md) and project conventions, and recommend closing unnecessary work.

## Workflow

1. **Locate the source material.** The spec and its tickets from the tracker or `.scratch/<feature-slug>/`, plus linked documents, durable decisions in comments, and referenced files.
2. **Resolve the comparison point.** Use the ticket's target, the configured default branch, a stacked base, or the merge base. Don't assume a branch name.
3. **Compare against the project.** Read the relevant architecture, ADRs, glossary, conventions, existing behavior, related issues, and in-flight work. Establish whether the request already exists or conflicts with another source of truth.
4. **Review readiness** using the checks below.
5. **Resolve ambiguity.** Research what code and docs can answer. If a product or domain decision remains, call the Skill tool with `grilling`, and keep unsettled choices under the spec's Further Notes rather than in ready tickets.
6. **Prepare source-of-truth changes** as exact replacement text or a structured patch, keeping each work item self-contained rather than leaving durable decisions in review comments. Edit, close or delete an issue or file only when the user asked for it or authorized it.

## Readiness checks

Check each work item against the templates and rules it uses in Matt Pocock's skills: the `<spec-template>` in `~/.agents/skills/to-spec/SKILL.md`, and the `<issue-template>`, `<local-ticket-template>` and `<vertical-slice-rules>` in `~/.agents/skills/to-tickets/SKILL.md`. Then add:

- **Stand-alone tickets:** an agent can act on **What to build** and the acceptance criteria without the thread.
- **Sizing:** flag tickets to merge (too small, one layer only, or only tests, docs or cleanup) and to split (beyond one fresh context window).
- **Blocking:** each **Blocked by** edge is a real dependency on merged output, with no cycles, and at least one ticket can start now.
- **Coverage:** together the tickets deliver every user story in the spec, and nothing outside it.

## Output

For each item report:

- **Verdict:** Ready / Ready after proposed edits / Blocked by decisions / Unnecessary
- **Evidence:** the code, docs, decisions, and related work checked; screenshots or videos where they help the user review
- **Proposed updates:** exact source changes, or the changes applied with authorization
- **Key fixes:** the most important scope, design, sizing, blocking, or acceptance corrections
- **Remaining questions:** only unresolved decisions that block implementation

Don't present repository labels as provider approval states. Before suggesting a readiness label such as `ready-for-agent`, confirm the repository defines it or use its configured equivalent.
