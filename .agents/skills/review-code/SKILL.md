---
name: review-code
description: Runs Matt Pocock's two-axis code-review with a stricter design bar, then posts the findings as a PR review or, without a PR, writes them to a Markdown file in the repo. Use when the user wants a branch, PR, or work in progress reviewed with the findings recorded.
disable-model-invocation: true
---

# review-code

Read `~/.agents/skills/code-review/SKILL.md` by path (in Claude Code the bare name `code-review` can resolve to the built-in review) and follow it, with two additions: the design bar below, then recording the report.

## 1. Add the design bar

Paste the design bar into the Standards sub-agent prompt beside the smell baseline, point it at `~/.agents/skills/codebase-design/SKILL.md` for the deep-module vocabulary and deletion test, and raise its word cap to 600.

### Design bar

Judge the design, not just whether the code works, and be ambitious about structural simplification. Flag:

- **File growth**: a PR that takes a file from under 1,000 lines to over 1,000 is a blocker unless it states a strong reason; any touched file over 500 lines is a smell. Compare `git show <fixed-point>:<path> | wc -l` with the working copy.
- **Spaghetti growth**: flags, branches and special cases bolted onto existing code instead of fitting its design.
- **Duplication beyond the diff**: for every new function, type or helper, search the whole repo for an existing implementation. A near-duplicate is a blocker; also flag existing code, in or out of the diff, that should be refactored onto a shared implementation.
- **Loose types and boundaries**: `any`, unchecked casts, magic strings and numbers, and untyped data crossing a module boundary.
- **Shallow modules**: layers that fail the deletion test.

Pair each finding with the boldest remedy that fits:

- Delete a whole layer of indirection rather than polishing it.
- Split a large file into smaller focused modules.
- Move feature-specific logic behind a dedicated abstraction.
- Replace condition chains with a typed model or explicit dispatcher.
- Separate orchestration from business logic.
- Reuse the existing canonical helper instead of a near-duplicate.
- Make type boundaries explicit so the control flow gets simpler.
- Parallelize independent work when that also simplifies the orchestration.

## 2. Record the findings

1. **Write the body** to `.tmp/`: a `<!-- review-code:review -->` marker, a `## Code review: <branch>` heading, a `Reviewed <fixed-point>...<head-sha>` line, then the report as produced. Tag each finding **blocker** (a documented-standard violation, a spec failure, or a design-bar blocker) or **nit** (any other smell or judgement call), without merging or reranking the axes.
2. **Find the PR** with the CLI for the branch's remote, not whichever is installed: `gh` for GitHub, `gt` (the Gitea CLI, formerly `tea`) for Forgejo and Gitea. `<cli> pr view --json number,url,author` selects the current branch's PR.
3. **With a PR**, run `<cli> pr review "$PR" --request-changes --body-file "$BODY"` when any finding is a blocker, else `--comment`. Hosts refuse change requests on your own PR, so comment when you are the author.
4. **Without a PR**, or when the CLI has no login for the remote's host, save the body to `docs/reviews/<date>-<branch-slug>.md`, leave it uncommitted, and give the user its path.

Done when the findings are on the PR as a review or in the repo file, and the user has its link or path.
