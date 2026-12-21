# Code review reference

Policy behind [review-code](SKILL.md): sizing, descriptions, dependencies, etiquette and failure modes.

## Change sizing

- ~100 changed lines is good, ~300 is fine for one logical change, ~1000 must be split. Deletions and automated refactors are exempt.
- Watch file size too: around 1000 total lines is a signal. Before growing a large file, decompose it first.
- One change = one self-contained thing with its tests, leaving the system working. Refactoring and new behaviour are separate changes (trivial renames may ride along).
- Split by **stack** (sequential dependencies), **file group** (different reviewers), **horizontal** (shared code or stubs, then consumers) or **vertical** (thin full-stack feature slices).

## Change descriptions

First line: short, imperative, standalone ("Delete the FizzBuzz RPC"). Body: what and why, decisions and context the code doesn't show, links to bugs, benchmarks or docs, and known shortcomings. Reject "Fix bug", "Fix build", "Add patch", "Moving code from A to B", "Phase 1", "Add convenience functions".

## Multi-model review

Different models have different blind spots: model A writes, model B reviews correctness and architecture, A addresses feedback, a human makes the final call. Brief the reviewer with the spec, the expected behaviour, the conventions to check, and the severity labels to use.

## Review speed

Respond within one business day at most, ideally soon after the request; several rounds a day is normal. Fast individual responses matter more than fast approval. Ask for oversized changes to be split rather than reviewing them whole.

## Disagreements

Resolve in this order: technical facts and data over opinion; the style guide rules style; design is judged on engineering principles, not taste; consistency with the codebase is fine if it doesn't degrade health. Don't accept "I'll clean it up later": require cleanup before merge unless it's an emergency, else a filed, self-assigned bug.

## Dependencies

**Adding**: can the existing stack do it? What's the size and bundle cost? Is it maintained? Any known vulnerabilities (`npm audit`)? Is the licence compatible? Prefer the standard library; every dependency is a liability.

**Upgrading** is a code change:

1. Read the changelog and, for majors, the migration notes; semver is a promise, not a guarantee.
2. One dependency (or small related group) per change, so a break has an obvious cause and a clean revert.
3. Green suite before and after; thin coverage around the dependency is the real finding, so add a test first.
4. Review the lockfile diff, not just `package.json`: one bump can move dozens of transitive packages.
5. Commit the lockfile, review it, never hand-edit it.

Audit triage and supply-chain risk (typosquatting, compromised maintainers) belong to `secure-and-harden`.

## Rationalizations to reject

- "It works" / "the tests pass": tests miss readability, architecture and security debt, which compounds.
- "I wrote it, so it's right": authors are blind to their own assumptions.
- "AI code is probably fine": it needs more scrutiny; it is confidently plausible when wrong.
- "The refactor is cleaner": if the reader holds as many concepts, it isn't.
- "It's a small addition": judge the resulting file and flow, not the diff size.
- "It's just a version bump" / "bump everything at once": a bump is unreviewed behaviour; bulk bumps hide the culprit.
- "We'll clean it up later": later never comes.

## Red flags

Unreviewed merges; review that only checks tests pass; evidence-free LGTM; security-sensitive changes without security review; PRs "too big to review"; bug fixes without regression tests; unlabelled comments; refactors that move code without reducing concepts; growing an already-large file; conditionals scattered into unrelated paths; bespoke near-duplicate helpers or feature logic in shared modules; bulk dependency bumps without changelog review; hand-edited, uncommitted or unreviewed lockfiles.
