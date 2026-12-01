---
name: review-code
description: Runs Matt Pocock's two-axis code-review with a stricter design bar, then posts the findings as a PR comment or, without a PR, writes them to a Markdown file in the repo. Use when the user wants a branch, PR, or work in progress reviewed with the findings recorded.
disable-model-invocation: true
---

# review-code

Read `~/.agents/skills/code-review/SKILL.md` by path (in Claude Code the bare name `code-review` resolves to the built-in review) and follow it, with two additions: the design bar below, then recording the report.

## 1. Add the design bar

Paste the design bar into the Standards sub-agent prompt beside the smell baseline, point it at `~/.agents/skills/codebase-design/SKILL.md` for the deep-module vocabulary and deletion test, and raise its word cap to 600.

### Design bar

Judge the design, not just whether the code works, and be ambitious about structural simplification. Flag:

- **File growth**: a PR that takes a file from under 1,000 lines to over 1,000 is a blocker unless it states a strong reason; any touched file over 500 lines is a smell. Compare `git show <fixed-point>:<path> | wc -l` with the working copy.
- **Spaghetti growth**: flags, branches and special cases bolted onto existing code instead of fitting its design.
- **Duplication beyond the diff**: for every new function, type or helper, search the whole repo for an existing implementation. A near-duplicate is a blocker; also flag existing code, in or out of the diff, that should be refactored onto a shared implementation.
- **Loose types and boundaries**: `any`, unchecked casts, magic strings and numbers, and untyped data crossing a module boundary.
- **Shallow modules**: layers that fail the deletion test.

Pair each finding with the boldest remedy that fits, such as deleting a layer, splitting a file, extracting a typed model or dispatcher, or reusing the canonical helper.

## 2. Add the project's review rules

If the project has a coding-standards doc (`CODING_STANDARDS.md` or the one `AGENTS.md` names), read it and give its review sections to the Standards sub-agent. Apply these defaults where it is silent:

- **Severity.** Blocker: a security or authorization defect, behavior that contradicts or omits the spec, or a violation of a documented hard rule. Nit: everything else. Duplication blocks only at three or more copies, or when the PR copies a helper it introduces.
- **Follow-up rounds.** Review only files changed since the last reviewed commit and run the project's lint on the whole tree. Raise unchanged code only for security or spec defects. Check a remedy against what earlier rounds asked and the author accepted before stating it.
- **Extract-then-sweep.** A PR that extracts a helper converts every call site of the old shape. Report leftovers once, as one finding listing every site.
- **Glossary.** A checker that owns words (a glossary lint) owns them: raise a word it deliberately ignores only for meaning, never as a word finding. Flag an allow-list entry that suppresses more than the string it names.
- **Stale branch.** When the branch lacks steering or checks that exist on the base, report "merge main" once and skip the findings the missing check would have produced. Find out with `git diff --name-only <merge-base> <base>` over the standards, glossary, lint config and checker paths.
- **Large diffs.** Read the whole diff; past roughly 3,000 changed lines, run one Standards review per top-level area.

## 3. Record the findings

1. **Write the body** to `.tmp/`: a `## Code review: <branch>` heading, a `Reviewed <fixed-point>...<head-sha>` line, then the report as produced. Tag each finding **blocker** (a documented-standard violation, a spec failure, or a design-bar blocker) or **nit** (any other smell or judgement call), without merging or reranking the axes.
2. **Write inline comments** to `.tmp/` as a JSON array of `{"path", "body", "new_position"}`, one per finding on a line the diff adds or changes, `new_position` being that line in the head file. Findings on other lines live only in the body, which keeps every finding either way.
3. **Post it on the PR** through [pr-host](../pr-host/SKILL.md), with `--request-changes` when any finding is a blocker, and tell the user its `as`, `url` and any fallback `reason`:

   ```bash
   node ~/.agents/skills/pr-host/scripts/pr.ts review ${PR:+"$PR"} --marker review-code:review \
     --body-file "$BODY" --comments-file "$INLINE" [--request-changes]
   ```

4. **Without a PR**, or with neither a CLI login nor an MCP server for the host, save the body to `docs/reviews/<date>-<branch-slug>.md`, leave it uncommitted, and give the user its path.
