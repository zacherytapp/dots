---
name: review-code
description: Reviews changes on five axes and reports blockers and nits. Use when reviewing a diff, branch or PR, including follow-up reviews.
char-budget: 7800
---

# Review code

Approve changes that improve code health and follow project conventions, even if you'd write them differently. Zero findings is valid. Follow the project's conventions, including its security and review documents, and global account rules. Read [REFERENCE.md](REFERENCE.md) for sizing, descriptions, dependencies and disputes.

## 1. Set the scope

- Read the task, issue or PR, project standards and verification evidence.
- Prefer MCP. On Forgejo use `forgejo` as `zakk` for ordinary reads and `forgejo-reviewer` (tool prefix `forgejo_reviewer`) as `agent_reviewer` for review history, inline review comments, approvals and change requests. Verify identity before posting. If the reviewer is unavailable or is the author, report privately. On GitHub use `github` with an authorized non-author account.
- Review `git diff <base>...HEAD` from the caller's fixed point, else the last reviewed commit, else the merge-base with the target branch. Include uncommitted changes only when requested.
- For re-reviews, load the previous report, check each blocker and review only new commits. If the prior SHA is no longer in history, review in full.

## 2. Read tests first

Check behavior, boundaries and regression coverage by reading. Take results from the author's report, the gate or CI at the reviewed SHA. Don't rerun suites, builds or lint. When no result exists for that SHA, say so in the report.

Run a test only to prove or disprove one specific finding: the single test or package that shows it, in a clean checkout at the reviewed SHA. Restore any file you change.

## 3. Delegate the review

Pick the number of fresh subagents by size and risk:

- **One, covering all five axes:** re-reviews, and changes under about 300 lines (ignoring generated files, lockfiles and docs) that touch nothing sensitive.
- **Two, in parallel (Security, and the other four axes):** changes of about 300 to 1,000 lines, and smaller ones that touch sign-in, permissions, sharing or privacy, secrets, untrusted input, migrations, sync, deletion or dependencies.
- **One per axis, in parallel:** changes over about 1,000 lines.

Give each the same range, requirements, project standards, test results and relevant prior blockers, plus the rule on running tests above. Each reads the full diff, callers and callees, then returns evidence for its axes without editing or posting.

The Security axis is the security review. Don't start another on the same range unless the user or project asks for one.

- **Correctness** — Spec gaps, empty inputs, boundaries, errors, races and inconsistent state.
- **Simplicity** — Unclear names, tangled control flow, repeated conditions, premature abstractions and dead code. Identify what can be removed.
- **Architecture** — Search for existing helpers and types. Check ownership, cycles, unsafe casts, silent fallbacks and oversized files. Refactors should reduce complexity.
- **Security** — Trace untrusted inputs through validation and resource authorization to use. Check injection, SSRF, filesystem boundaries, session controls, secrets, personal data and dependency risks (typosquatting, ownership changes, install scripts and forced audit fixes).
- **Performance** — N+1 queries, unbounded work, missing pagination, blocking hot paths and needless renders.

## 4. Verify and rank

Consolidate the reports. Drop duplicates and findings disproved by guards, callers or tests. Separate pre-existing defects from regressions. Rank correctness and security first, then structure, then the rest.

- **blocker** — Security defects, data loss, broken or missing requirements, documented rule violations or architectural regressions.
- **nit** — Everything else, including preferences and suggestions.

Give each finding a `path:line`, concrete impact and remedy. Prefer fixes that remove complexity. Critique the code directly and leave fixes to the author.

## 5. Report once

Use `## Code review: <branch>`, then `Reviewed <base>...<head-sha>`. For `Re-reviewed`, mark each prior blocker **fixed**, **answered** with evidence or **still open**. **Request changes** if any blocker remains, otherwise **approve** with evidence. Start each finding with **blocker** or **nit**. Include tests, probes and results.

For a private or reply-only review, return the report here and stop. Otherwise submit one **formal PR review** under the selected account, pinned to the reviewed SHA, with inline findings on changed lines. Return the URL. If the head moved, review new commits first. If no PR or formal verdict is available, give the full report in this thread and ask where to post it. Never substitute a comment.

If MCP lacks the required capability or is unavailable, use `$REVIEW` (this skill’s `scripts/review.ts`, Node 24+, GitHub `gh` or Forgejo `tea` and `gt-reviewer`). Verify an uncertain submission before retrying.

```bash
node $REVIEW last [<pr>]
node $REVIEW post [<pr>] --event request-changes|approve --body-file .tmp/review-body.md \
  --comments-file .tmp/review-comments.json
```

Use `[{"path":"file","line":1,"body":"finding"}]` for inline comments. Delete both temporary files afterwards. Exit 4 means unavailable or invalid identity or host. Exit 6 means the head moved.
