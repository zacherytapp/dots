---
name: review-code
description: Runs Matt Pocock's two-axis code-review with a stricter design bar, then posts the findings as a PR comment or, without a PR, writes them to a Markdown file in the repo. Use when the user wants a branch, PR, or work in progress reviewed with the findings recorded.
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
2. **Write inline comments** to `.tmp/` as a JSON array of `{"path", "body", "new_position"}`, one per finding on a line the diff adds or changes, `new_position` being that line in the head file. Findings on other lines live only in the body, which keeps every finding either way.
3. **Post it on the PR** the user named, else the current branch's, through [pr-host](../pr-host/SKILL.md), with `--request-changes` when any finding is a blocker:

   ```bash
   node ~/.agents/skills/pr-host/scripts/pr.ts review ${PR:+"$PR"} --marker review-code:review \
     --body-file "$BODY" --comments-file "$INLINE" [--request-changes]
   ```

   It reviews as the host's review agent (`agent_reviewer` on Forgejo) and falls back to your own marker comment, edited in place on a rerun, when the agent has no login or cannot see the repository. Its JSON gives `as` (`reviewer` or `user`), `url`, and the fallback `reason`; tell the user which one posted and why.

   On exit 4 (no CLI login for the host), post the body through the host's MCP server if one is connected (`create_issue_comment` on `forgejo`) and take the URL from its result. A `create_pull_review` from your own account stays out of the comment thread, so it does not count.

4. **Without a PR**, or with neither a CLI login nor an MCP server for the host, save the body to `docs/reviews/<date>-<branch-slug>.md`, leave it uncommitted, and give the user its path.

Done when the user has the URL `pr.ts` or the MCP printed, and who posted it, or the path of the repo file.
