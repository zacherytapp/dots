---
name: implement
description: "Builds a spec, PRD, tickets or task list in thin, verifiable slices, giving each slice to a subagent. Start it with the work to build; other skills hand it a task list."
disable-model-invocation: true
---

# Implement

The input is a spec, PRD, one or more tickets, or a task list. The goal is all of it implemented in a single branch.

If the work has no tasks yet, read and follow [to-tasks](../to-tasks/SKILL.md) to break it down first.

## Orchestration

- Optionally run an exploration subagent first for anything the spec or tickets need explored, so implementation subagents can focus on building.
- Check `git worktree list` and reuse the integration checkout when present. Place new manually managed worktrees in `~/.worktrees/<project>/<slug>`, e.g. `~/.worktrees/app/feat-auth`. Give each worker the exact checkout path. Respect repository restrictions on branching.
- Give each slice to an implementation subagent that starts with a fresh context window. Run them in the background, in parallel wherever slices don't depend on each other.
- Each subagent runs the steps below for its slice, commit included, and follows the rules after them.
- **Run the project's full local checks once**, on the committed branch with all slices integrated. Workers run only the tests their slice affects. After later fixes, rerun only the affected tests.
- **Verify end to end** after that when the change affects a user-facing workflow, access control, data sync or stored data. Otherwise the checks are enough. Have a fresh subagent run the changed workflow and try to break it with unusual or oversized inputs, cancellation, repeated actions, resume, noninteractive mode or disabled flags as applicable. Tell it not to rerun existing test suites. Have it report what it tried and what happened. Fix any regressions and rerun the failing cases.
- **Review once**, when every ticket is integrated, checked and, where needed, verified, and before opening the PR. Never review single slices or tickets, and tell workers to leave reviews to you. Have a fresh subagent read and follow [review-code](../review-code/SKILL.md) on the whole branch against its merge-base, keeping the report in its reply. Give it the test and gate results for HEAD so it doesn't rerun them. It covers security, so start a separate security review only when the user or project asks for one, alongside it. Fix all blockers and rerun the affected tests. Have the reviewer confirm each one is resolved before opening the PR.
- Then read and follow [file-pr](../file-pr/SKILL.md) to open one PR for the whole implementation or update the existing one. Finish with all CI jobs passing on the latest commit.
- If the PR shows changes requested, once CI passes have the reviewer confirm every blocker is resolved at that commit, then approve from the review account that requested them to clear the status. If another person requested them, ask for their re-review instead.

## Steps

1. **Implement** the smallest complete piece of functionality.
2. **Test**: run only the tests for what has been built, writing one if none exists.
3. **Verify**: confirm the slice works as expected (tests pass, build succeeds, manual check).
4. **Commit**: save progress with a descriptive message in the project's commit format.
5. **Move to the next slice**: carry forward, don't restart.

## Slicing strategies

- **Vertical slices** (preferred): build one complete path through the stack, so each slice delivers working end-to-end functionality.
- **Contract-first**: when backend and frontend need to develop in parallel, fix the contract between them first.
- **Risk-first**: tackle the riskiest or most uncertain piece first.

## Implementation rules

1. **Simplicity first.** Before writing any code, ask what the simplest thing that could work is. Three similar lines beat a premature abstraction. Implement the naive, obviously correct version first, and optimize only after tests prove it correct.
2. **Scope discipline.** Touch only what the task requires. Note anything outside your scope instead of fixing it:

   ```text
   NOTICED BUT NOT TOUCHING:
   - src/utils/format.ts has an unused import (unrelated to this task)
   - The auth middleware could use better error messages (separate task)
   → Want me to create tasks for these?
   ```

   For each one the user wants pursued, read and follow [handoff](../handoff/SKILL.md) with that issue as the next session's focus, to validate and scope it in a separate background session.

3. **One thing at a time.** Each increment changes one logical thing. Don't mix concerns.
4. **Keep it compilable.** After each increment the project builds and existing tests pass. Never leave the codebase broken between slices.
5. **Feature flags for incomplete features**, so small increments can merge to the main branch without exposing unfinished work.
6. **Safe defaults.** New code defaults to safe, conservative behavior.
7. **Rollback-friendly.** Each increment can be reverted on its own.

## Red flags

- More than 100 lines of code written without running tests
- Multiple unrelated changes in a single increment
- Skipping the test or verify step to move faster
- Build or tests broken between increments
- Large uncommitted changes accumulating
- Building abstractions before the third use case demands them
- Creating new utility files for one-time operations
- Running the same build or test command twice in a row without a code change between
