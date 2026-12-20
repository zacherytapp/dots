---
name: incremental-implementation
description: "Delivers changes incrementally in thin, verifiable slices. Use when implementing any feature or change that touches more than one file, or when picking up the next task from a plan."
disable-model-invocation: true
---

# Overview

You have been handed spec, a PRD, or one or more tickets. Follow the instructions below to build the functionality. The goal is the entire spec, PRD or ticket(s) implemented in a single branch.

The goal is the entire spec implemented on a single branch with every issue resolved.

Implementation subagents should be run in the background where possible and work should be parallelized whenever possible.

# Incremental Implementation

## Overview

Build in thin vertical slices — implement one piece, test it, verify it, then expand. Avoid implementing an entire feature in one pass.

Start every subagent with a fresh context window. Implementation subagents should be run in the background where possible for maximum concurrency.

Optional: Use an exploration subagent to conduct any exploration required by the spec or tickets. This allows implementation subagents focus on implementation. Create the integration worktree.

## Steps

1. **Implement** the smallest complete piece of functionality
2. **Test** — run only tests on what has been built (or write a test if none exists)
3. **Verify** — confirm the slice works as expected (tests pass, build succeeds, manual check)
4. **Commit** -- save your progress with a descriptive message. Use project conventions.
5. **Move to the next slice** — carry forward, don't restart

## Slicing Strategies

- Vertical Slices (Preferred). Build one complete path through the stack. Each slice delivers working end-to-end functionality.
- Contract-First Slicing. Use when backend and frontend need to develop in parallel.
- Risk-First Slicing. Tackle the riskiest or most uncertain piece first.

## Implementation Rules

0. Simplicity First. Before writing any code, ask: "What is the simplest thing that could work?" Three similar lines of code is better than a premature abstraction. Implement the naive, obviously-correct version first. Optimize only after correctness is proven with tests.
1. Scope Discipline. Touch only what the task requires. If you notice something outside your scope, note it - don't fix it:

```
NOTICED BUT NOT TOUCHING:
- src/utils/format.ts has an unused import (unrelated to this task)
- The auth middleware could use better error messages (separate task)
→ Want me to create tasks for these?
```

If the user wants the issue, create a separate background session using the `handoff` skill to validate and scope the work for each issue found.

3. One Thing at a Time. Each increment changes one logical thing. Don't mix concerns.
4. Keep It Compilable. After each increment, the project must build and existing tests must pass. Don't leave the codebase in a broken state between slices.
5. Feature Flags for Incomplete Features. This lets you merge small increments to the main branch without exposing incomplete work.
6. Safe Defaults. New code should default to safe, conservative behavior.
7. Rollback-Friendly. Each increment should be independently revertable.

## Red Flags

- More than 100 lines of code written without running tests
- Multiple unrelated changes in a single increment
- Skipping the test/verify step to move faster
- Build or tests broken between increments
- Large uncommitted changes accumulating
- Building abstractions before the third use case demands it
- Creating new utility files for one-time operations
- Running the same build/test command twice in a row without any intervening code change
