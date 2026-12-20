---
name: review-code
description: Reviews a diff, branch or pull request for correctness, simplicity, architecture, security and performance, and reports findings by severity. Use when the user wants a change reviewed before merge, or another skill needs review findings for a PR.
disable-model-invocation: true
---

# review-code

Approve a change that clearly improves code health and follows the project's conventions, even when you would have written it differently. Zero findings is a valid result; never invent one.

## 1. Understand the change

- Fix the range: the fixed point the caller gave, else the merge-base with the default branch. Review `git diff <fixed-point>...HEAD` plus uncommitted work when asked.
- Read the spec: the linked issue, PR description or the user's task. Read the project's standards (`AGENTS.md`, `CODING_STANDARDS.md`) and hold the change to them.
- Before running anything, check that `git status --short` is empty and `HEAD` is the reviewed commit, so evidence describes the change and not stray edits. Name the reviewed ref in the report.

## 2. Read the tests first

Check that tests exist, assert behavior instead of implementation, and cover the edge cases. A bug fix needs a regression test.

Prove that they would catch a regression: invert one condition the change adds, run the suite, then restore the file. A mutation that stays green is a finding that names the missing test case.

## 3. Review on five axes

Read the whole diff, and the callers and callees it touches.

- **Correctness**: matches the spec; handles null, empty and boundary values; handles error paths; no off-by-one, race or inconsistent state.
- **Simplicity**: descriptive names; straightforward control flow; no clever tricks, speculative abstractions or dead code (unused variables, compatibility shims, `// removed` comments). Ask whether far fewer lines would do. A conditional bolted onto an unrelated flow, or repeated conditionals on one shape, is a design smell, not a nit.
- **Architecture**: follows existing patterns or justifies the new one; reuses the canonical helper instead of a near-duplicate (search the repo for each new function and type); keeps feature logic out of shared modules; keeps dependencies acyclic; makes type boundaries explicit instead of `any`, casts and silent fallbacks. A refactor must reduce the concepts a reader holds, not relocate them. A file pushed past about 1,000 lines should be decomposed first.
- **Security**: find each point where the diff takes in a value an outsider wrote (requests, uploads, webhooks, API and LLM responses, files, logs, process arguments, job payloads) and trace it to where it is used.
  - Input is validated server-side at the boundary; no SQL, shell command, `eval` or raw HTML is built from it.
  - Each request checks that the caller may act on that specific resource, not only that they are logged in.
  - No secrets in code, logs or responses; errors expose no stack traces or internals; sensitive fields are stripped.
  - Session cookies are `httpOnly`, `secure` and `sameSite`; CORS has no wildcard with credentials; auth endpoints are rate limited.
  - A server-side fetch of a user-influenced URL allowlists the host and rejects private addresses and redirects.
  - A delete, move or overwrite of a derived path resolves symlinks and confirms an allowlisted root and ownership first.
  - LLM output is validated before it reaches a query, shell, DOM or file path, and permissions are enforced in code, not in the prompt.
  - New personal data has a stated purpose, a retention limit and a deletion path, and stays out of telemetry.
- **Performance**: no N+1 queries, unbounded loops or fetches, missing pagination, blocking calls on hot paths or needless re-renders.

For a new or upgraded dependency, check that the existing stack can't do the job, read the changelog and the lockfile diff, and expect one dependency per change. Check the package's ownership, age and name for typosquatting, and flag any newly approved install script or forced audit fix.

## 4. Verify and rank the findings

Check each finding against the callers, guards and tests that reach the code, and drop it when they rule it out. Mark defects already in the base as pre-existing, apart from regressions.

Tag each finding:

- **blocker**: a security or authorization defect, data loss, broken or missing spec behavior, a violated documented rule, or a change that makes the structure actively worse.
- **nit**: everything else, including style, optional simplifications and judgement calls.

Give every finding a `path:line`, a concrete failure or cost (quantified when you can), and the remedy. For structural findings name the move, preferring the one that removes pieces: replace a conditional chain with a typed model or dispatcher, collapse duplicate branches, separate orchestration from business logic, move feature logic to its owning module, delete a pass-through wrapper, or split a file.

Order by leverage: correctness and security, then structure, then the rest. A few high-conviction findings beat a long list. State real problems plainly without softening them, and comment on the code, not the author.

## 5. Report

Write a `## Code review: <branch>` heading, a `Reviewed <fixed-point>...<head-sha>` line, a verdict (**approve** or **request changes**, the latter when any blocker stands), then one list item per finding that begins `**blocker**` or `**nit**`. Add the tests and probes you ran with their results.

For a PR, post the report through [pr-host](../pr-host/SKILL.md) and tell the user its `as` and `url`. Write the body to `.tmp/`, and optionally inline comments as a JSON array of `{"path", "body", "new_position"}` for findings on lines the diff adds or changes:

```bash
node ~/.agents/skills/pr-host/scripts/pr.ts review ${PR:+"$PR"} --marker review-code:review \
  --body-file "$BODY" [--comments-file "$INLINE"] [--request-changes]
```

Without a PR, give the report in your reply. Change no code; the author decides what to fix.
