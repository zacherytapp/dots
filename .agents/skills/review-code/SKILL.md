---
name: review-code
description: Reviews changes on five axes and reports blockers and nits. Use when reviewing a diff, branch or PR, including follow-up reviews.
char-budget: 7800
---

# Review code

Approve changes that improve code health and follow project conventions, even if you'd write them differently. Zero findings is valid. **Project docs override this skill where they differ.** Read [REFERENCE.md](REFERENCE.md) for sizing, descriptions, dependencies and disputes.

## 1. Set the scope

- Read the task, issue or PR, project standards and verification evidence.
- On a PR, check the target host for a dedicated reviewer account (e.g. `forgejo_reviewer` MCP). Use it for review history and posting when configured. Otherwise use an authorized non-author account.
- Review `git diff <base>...HEAD` from the caller's fixed point, else the last reviewed commit, else the merge-base with the target branch. Include uncommitted changes only when requested.
- For re-reviews, load the previous report, check each blocker and review only new commits. If the prior SHA is no longer in history, review in full.

## 2. Read tests first

Check behavior, boundaries and regression coverage. Before running probes, verify a clean checkout at the reviewed SHA. Invert one changed condition, run the suite and restore the file. If tests stay green, identify the missing case.

## 3. Delegate five independent reviews

Start **one fresh subagent per axis** in parallel. Give each the same range, requirements, project standards and relevant prior blockers. Each reads the full diff, callers and callees, then returns evidence for its axis without editing or posting.

- **Correctness** — Spec gaps, empty inputs, boundaries, errors, races and inconsistent state.
- **Simplicity** — Unclear names, tangled control flow, repeated conditions, premature abstractions and dead code. Identify what can be removed.
- **Architecture** — Search for existing helpers and types. Check ownership, cycles, unsafe casts, silent fallbacks and oversized files. Refactors should reduce complexity.
- **Security** — Trace untrusted inputs through validation and resource authorization to use. Check injection, SSRF, filesystem boundaries, session controls, secrets, personal data and dependency risks (typosquatting, ownership changes, install scripts and forced audit fixes).
- **Performance** — N+1 queries, unbounded work, missing pagination, blocking hot paths and needless renders.

## 4. Verify and rank

Consolidate all five reports. Drop duplicates and findings disproved by guards, callers or tests. Separate pre-existing defects from regressions. Rank correctness and security first, then structure, then the rest.

- **blocker** — Security defects, data loss, broken or missing requirements, documented rule violations or architectural regressions.
- **nit** — Everything else, including preferences and suggestions.

Give each finding a `path:line`, concrete impact and remedy. Prefer fixes that remove complexity. Critique the code directly and leave fixes to the author.

## 5. Report once

Use `## Code review: <branch>`, then `Reviewed <base>...<head-sha>`. For `Re-reviewed`, mark each prior blocker **fixed**, **answered** with evidence or **still open**. **Request changes** if any blocker remains, otherwise **approve** with evidence. Start each finding with **blocker** or **nit**. Include tests, probes and results.

For a private or reply-only review, return the report here and stop. Otherwise submit one **formal PR review** under the selected account, pinned to the reviewed SHA, with inline findings on changed lines. Return the URL. If the head moved, review new commits first. If no PR or formal verdict is available, give the full report in this thread and ask where to post it. Never substitute a comment.

Use the host's review tools or, when the CLI uses the selected account, `$REVIEW` (this skill's `scripts/review.ts`, Node 24+, GitHub `gh` or Forgejo `gt`):

```bash
node $REVIEW last [<pr>]
node $REVIEW post [<pr>] --event request-changes|approve --body-file .tmp/review-body.md \
  --comments-file .tmp/review-comments.json
```

Use `[{"path":"file","line":1,"body":"finding"}]` for inline comments. Delete both temporary files afterwards. Exit 4 means missing CLI login, 6 means the head moved. Never run `post` as the PR author because it downgrades the verdict to a comment.
