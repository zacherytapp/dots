---
name: to-tasks
description: Breaks work into ordered tasks. Use when you have a spec or clear requirements and need to break work into implementable tasks.
disable-model-invocation: true
---

# Overview

Break a plan, spec, PRD, or conversation into small, verifiable tasks with explicit acceptance criteria. Every task should be small enough to implement, test, and verify in a single focused session.

Before starting, pick the target: the issue tracker the project's instructions designate (GitHub, Forgejo, Jira, beads and so on), else files under `docs/tasks/<feature>/`. Prefer the tracker’s MCP (`github` or `forgejo` as `zakk`). Use an authenticated CLI (`gh` or `tea`) for missing operations or an unavailable MCP. If the designated tracker is unreachable, stop and ask before changing targets.

## Process

Before writing any code, operate in read-only mode - with the following steps:

1. Gather context. This could be reviewing a given spec or reviewing conversation context. If it's a ticket or issue, fetch it and read its full body, comments and context.
2. (Optional) Explore codebase. Leverage a one or more subagents to explore the codebase to understand the current state of the code.
3. Identify the Dependency Graph. Implementation order follows the dependency graph bottom-up: build foundations first.
4. Slice Vertically. Instead of building all the database, then all the API, then all the UI — build one complete feature path at a time.
5. Write Tasks. Each task follows this structure, whether it lands in the markdown task list or as an item in an external tracker.
6. Order and Checkpoint. Add explicit checkpoints to the task list target. For example:

```markdown
## Checkpoint: After Tasks 1-3

- [ ] All tests pass
- [ ] Application builds without errors
- [ ] Core user flow works end-to-end
- [ ] Review with human before proceeding
```

## Task Sizing Guidelines

| Size   | Files | Scope                                 | Example                              |
| ------ | ----- | ------------------------------------- | ------------------------------------ |
| **XS** | 1     | Single function or config change      | Add a validation rule                |
| **S**  | 1-2   | One component or endpoint             | Add a new API endpoint               |
| **M**  | 3-5   | One feature slice                     | User registration flow               |
| **L**  | 5-8   | Multi-component feature               | Search with filtering and pagination |
| **XL** | 8+    | **Too large — break it down further** | —                                    |

Break any task of size L or larger into smaller ones. An agent performs best on S and M tasks.

## Output Files and Issue Tracker

Either target holds:

- A plan. This includes design decisions, risks and open questions that don't map cleanly onto individual issues/tasks.
- Task list. Record each task in the target system.

If a spec or other item already exists, link its latest version from the plan, but do not modify it.

Never overwrite an incomplete plan. Check whether they already exist and still contain unchecked tasks. Ask the user if there's anything that's uncertain.

### Output Files (Default)

Write two files in `docs/tasks/<feature>/`, creating the directories as needed, with `<feature>` matching the spec's `docs/specs/<feature>.md` when there is one:

- `plan.md`: the plan template below. Its phases name tasks by number and title only.
- `todo.md`: every task in the task template, in dependency order, with the checkpoints between them. It is the one checklist ticked off during implementation.

### Issue Tracker

- Use labels to identify the plan and tasks, create links between tickets, the spec and the plan as needed.
- Record checkpoints as tracker items too or as a checklist in the plan.
- Each ticket should reference the plan.

## Parallelization Opportunities

When multiple agents or sessions are available:

- **Safe to parallelize:** Independent feature slices, tests for already-implemented features, documentation
- **Must be sequential:** Database migrations, shared state changes, dependency chains
- **Needs coordination:** Features that share an API contract (define the contract first, then parallelize)

## Red Flags

- Starting implementation without a written task list
- Overwriting a `plan.md` or `todo.md` that still has unchecked tasks for different work, without asking
- Writing `todo.md` when the project has designated an external tracker (or scattering tasks across both)
- Tasks that say "implement the feature" without acceptance criteria
- No verification steps in the plan
- All tasks are XL-sized
- No checkpoints between tasks

## Templates

<plan-template>

```markdown
# Implementation Plan: [Feature/Project Name]

Source spec: [the spec and version this plan was generated from, e.g. docs/specs/<feature>.md V2, or its tracker item; omit if no spec]

## Overview

[One paragraph summary of what we're building]

## Architecture Decisions

- [Key decision 1 and rationale]
- [Key decision 2 and rationale]

## Phases

1. Foundation: Task 1 [title], Task 2 [title]; checkpoint: tests pass, builds clean
2. Core features: Task 3 [title], Task 4 [title]; checkpoint: end-to-end flow works
3. Polish: Task 5 [title], Task 6 [title]; checkpoint: all acceptance criteria met, ready for review

## Risks and Mitigations

| Risk   | Impact         | Mitigation |
| ------ | -------------- | ---------- |
| [Risk] | [High/Med/Low] | [Strategy] |

## Open Questions

- [Question needing human input]
```

</plan-template>

<task-template>

```markdown
## Task [N]: [Short descriptive title]

**Description:** One paragraph explaining what this task accomplishes.

**Acceptance criteria:**

- [ ] [Specific, testable condition]
- [ ] [Specific, testable condition]

**Verification:**

- [ ] Tests pass: [the repository's focused-test command]
- [ ] Build succeeds: [the repository's build command]
- [ ] Manual check: [description of what to verify]

**Dependencies:** [Task numbers this depends on, or "None"]

**Files likely touched:**

- `src/path/to/file.ts`
- `tests/path/to/test.ts`

**Estimated scope:** [XS: 1 file | S: 1-2 files | M: 3-5 files]
```

</task-template>
