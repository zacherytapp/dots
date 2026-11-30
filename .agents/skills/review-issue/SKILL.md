---
name: review-issue
description: Reviews issues, specs, and tickets for necessity, consistency with the project, and implementation readiness. Use when the user wants a spec or ticket checked before implementation.
disable-model-invocation: true
---

# Review Issues and Specs

Workflow: Matt Pocock's `to-spec` / `to-tickets` → **`review-issue`** → `implement-spec`.

## Goal

Decide whether each work item is needed, consistent with the current project, and implementable without guessing. This is requirements and design review; PR review belongs to `review-code`. Project goals and standards supersede this skill.

Apply [design-standards.md](design-standards.md) and project conventions. Recommend closing unnecessary work, but close issues or delete source files only with explicit approval.

## Workflow

1. **Locate the source material.** The spec and its tickets from the tracker or `.scratch/<feature-slug>/`, plus linked documents, durable decisions in comments, and referenced files.
2. **Resolve the comparison point.** Use the ticket's target, the configured default branch, a stacked base, or the merge base. Don't assume a branch name.
3. **Compare against the project.** Read the relevant architecture, ADRs, glossary, conventions, existing behavior, related issues, and in-flight work. Establish whether the request already exists or conflicts with another source of truth.
4. **Review readiness** using the checks below.
5. **Resolve ambiguity.** Research what code and docs can answer. If a product or domain decision remains, call the Skill tool with `grilling`, and keep unsettled choices under the spec's Further Notes rather than in ready tickets.
6. **Prepare source-of-truth changes.** By default, give exact replacement text or a structured patch. Edit an issue or file directly only when the user asked for updates or otherwise authorized them. Keep each work item self-contained; don't leave durable decisions only in review comments.

Use additional agents only when the harness supports them and the review areas are independent; otherwise review each area sequentially.

## Readiness checks

The templates live in Matt Pocock's skills: the `<spec-template>` in `~/.agents/skills/to-spec/SKILL.md`, and the `<issue-template>`, `<local-ticket-template>` and `<vertical-slice-rules>` in `~/.agents/skills/to-tickets/SKILL.md`. Read the ones the work item uses.

- **Spec** follows the spec template: every section present, user stories cover all actors and failure flows, decisions settled rather than assumed, glossary terms used, no volatile file paths, and testing decisions limited to the minimum behaviors at the fewest seams.
- **Tickets** follow the ticket template and stand alone: concrete, observable acceptance criteria and a **What to build** an agent can act on without the thread.
- **Sizing:** each ticket is a vertical slice that fits one fresh context window. Flag tickets to merge (too small, one layer only, or only tests, docs, or cleanup) and tickets to split (beyond one context window).
- **Blocking:** every ticket states **Blocked by**; each edge is a real dependency on merged output, with its reason; there are no cycles; and at least one ticket can start now.
- **Coverage:** together the tickets deliver every user story in the spec, and nothing outside it.

## Output

For each item report:

- **Verdict:** Ready / Ready after proposed edits / Blocked by decisions / Unnecessary
- **Evidence:** the code, docs, decisions, and related work checked; screenshots or videos where they help the user review
- **Proposed updates:** exact source changes, or the changes applied with authorization
- **Key fixes:** the most important scope, design, sizing, blocking, or acceptance corrections
- **Remaining questions:** only unresolved decisions that block implementation

Don't present repository labels as provider approval states. Before suggesting a readiness label such as `ready-for-agent`, confirm the repository defines it or use its configured equivalent.
