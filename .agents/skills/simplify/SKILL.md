---
name: simplify
description: Simplifies working code for clarity while preserving exact behavior. Use when code works but is harder to read, maintain or extend than it should be, when a review flags complexity, or when asked to simplify, clean up or un-nest a function or module, even when the code is pasted inline.
---

# Simplify

Goal: code a new teammate understands faster than the original. Not fewer lines.

Skip it when the code is already clear, you don't yet understand it, the simpler form would be measurably slower on a hot path, or the module is about to be rewritten.

## Rules

1. **Preserve behavior exactly.** Same outputs for every input, same errors, same side effects in the same order. Existing tests pass unmodified. If unsure a change is equivalent, don't make it.
2. **Follow project conventions.** Read `CLAUDE.md`/`AGENTS.md` and neighboring code; match its imports, declaration style, naming, error handling and type depth. Imposing outside preferences is churn.
3. **Clarity over cleverness.** Prefer explicit code when the compact form needs a mental pause: nested ternaries become guard clauses or lookups, dense reduces become named loops or steps.
4. **Don't over-simplify.** Keep helpers that name a concept, keep unrelated logic apart, keep abstractions that serve testing or a real extension point.
5. **Stay in scope.** Default to recently changed code. No drive-by refactors unless asked.

## Process

### 1. Understand first (Chesterton's Fence)

Before changing or removing anything, know its responsibility, callers and callees, edge cases and error paths, the tests that pin it, and why it was written this way (check `git blame`/`git log -L`). If you can't answer these, read more.

### 2. Find concrete signals

- **Structure:** nesting 3+ deep → guard clauses or extraction; functions over ~50 lines with several jobs → split; nested ternaries → if/switch/lookup; boolean flag params → options object or separate functions; repeated conditionals → named predicate.
- **Naming:** generic (`data`, `temp`, `val`) or abbreviated (`usr`, `cfg`) names → describe the content; misleading names (a `get` that mutates) → rename to the real behavior.
- **Comments:** delete ones that restate the code; keep ones that explain why.
- **Redundancy:** 5+ duplicated lines → shared function; dead code, unused variables, commented-out blocks → remove once confirmed dead; pass-through wrappers, single-strategy patterns, speculative abstractions → inline; redundant casts, `return await`, `if (x) return true; return false` → drop.
- **Judgment calls** such as prop drilling or architectural moves: flag them, don't auto-refactor.

### 3. Apply incrementally

One simplification at a time: change, run the relevant tests, keep it if green, revert and rethink if red. Keep refactors in their own commits or PR, apart from feature or fix work. Past ~500 touched lines, use a codemod, AST transform or scripted edit instead of hand edits.

### 4. Verify the whole

- Tests, build, lint and formatter pass, with no test edits and no new warnings.
- The result is genuinely easier to read and the diff is clean, reviewable and on-scope.
- No error handling was removed or weakened, and nothing dead is left (unused imports, unreachable branches).

Revert any change that came out longer or harder to follow. Not every attempt succeeds.

## Red flags

- A test had to change to pass: behavior changed.
- Renames that follow your taste, not the project's.
- "Cleaner" code with error handling removed.
- Simplifying code you don't fully understand.
- One large batch of unrelated simplifications.
