---
name: document
description: Records decisions as ADRs, writes docs that explain why, and checks whether docs have drifted from the code they describe. Use when making an architecture decision or choosing between approaches, when changing a public API or shipping user-facing behavior, when updating a README, changelog or agent rules file, or when docs may be stale.
---

# Document

Document the why: context, constraints, rejected alternatives and trade-offs. Code already shows the what. Skip obvious code and throwaway prototypes.

## ADRs

Write one for any decision that would be expensive to reverse: a framework or major dependency, a data model, auth, API style, build or hosting.

Match the existing convention first: existing ADRs, project instructions, ADR tooling (such as `.adr-dir`). Reuse their directory, markup, numbering, filename pattern and headings, and flag conflicting evidence rather than starting another scheme. Without one, use `docs/decisions/NNNN-title.md` with a `# ADR-NNNN: Title` heading, `Status` (Proposed, Accepted, Superseded by ADR-NNNN, Deprecated), `Date`, then sections Context, Decision, Alternatives considered (pros, cons, why rejected) and Consequences (good and bad).

Never delete or rewrite an accepted ADR. Supersede it with a new one and mark the old one superseded.

## Code and project docs

- Comments: intent, gotchas and known gaps, not what the line does. Link the ADR behind a constraint. Delete commented-out code; do the work instead of leaving a `TODO`.
- Public APIs: parameters, return value, errors and a short example, in the project's format (TSDoc, OpenAPI, docstrings).
- README: what it is, quick start, main commands, an architecture overview linking ADRs.
- Changelog: for shipped changes, append dated entries under Added, Changed or Fixed with issue or PR numbers and the why. Never rewrite or collapse earlier entries.
- Agent files (`CLAUDE.md`, `AGENTS.md`, rules, specs): update when conventions change, so agents don't re-decide them.

## Editing prose

Clearer wording must not change the facts. Keep every name, number, unit, command, path, link, condition, caveat and trade-off, checked against the code. Cut filler, but never swap an unsupported claim for an invented example or a stronger guarantee. Diff against the original and restore any lost qualifier.

## Drift

Judge staleness from git history, not from how confident the doc sounds:

```bash
code=$(git log -1 --format=%H -- src/limiter.ts)
doc=$(git log -1 --format=%H -- docs/limiter.md)
git merge-base --is-ancestor "$doc" "$code" && echo "stale: code changed after the doc"
```

- Same commit, or the doc's commit descends from the code's: current.
- Either path has no commits, or neither commit is an ancestor of the other: report "can't tell", never "current".
- In a shallow clone, commits at the boundary (listed in `$(git rev-parse --git-path shallow)`) falsely look changed together; `git fetch --unshallow` first.

## Done when

Significant decisions have ADRs in the project's convention; API, user-facing and convention changes are reflected in API docs, changelog and agent files; prose edits kept every fact and qualifier; undeterminable freshness is reported as "can't tell".
