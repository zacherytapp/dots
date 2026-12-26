---
name: file-pr
description: Creates clear pull requests on GitHub or Forgejo. Use when the user asks to open, create, or file a pull request.
---

# File a Pull Request

## 1. Prepare the branch

- Read the user's request, repository instructions, and pull request template.
- Resolve the **base remote** (the repository the PR targets) and its default branch, unless the user names another base. The **head remote** is one you can push to; the two differ on a fork. Fetch the base remote, then inspect `<base-remote>/<base>..HEAD`.
- Confirm the diff holds only the intended work. Before the branch's first push, rebase or merge the current base by project convention and squash fixup commits. Once it is pushed, only add commits: rewriting a published branch needs a force-push, which the PR skills never do.

Check `git worktree list` and reuse the branch’s checkout. For a new worktree, create the project directory under `~/.worktrees/` and run `git worktree add --no-track -b <branch> "$HOME/.worktrees/<project>/<slug>" <base>`. Use the main repository name and a flat branch slug, e.g. `~/.worktrees/app/feat-auth`. Avoid tracking the base.

## 2. Write the title

Use the repository's format, else Conventional Commits 1.0.0: `<type>(<scope>): <subject>`, with a type such as `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`, `build` or `ci`, a scope when evident, and an imperative subject of at most 50 characters without a trailing period, naming the outcome a reader cares about in plain words.

## 3. Write the description

Use the repository's PR template when there is one; otherwise this body, with no preamble, brief prose and the project's own vocabulary (its `GLOSSARY.md` when there is one):

```markdown
## Summary

<the smallest view that makes the change clear>

## Evidence

- **Before:** <screenshot, output or failing test run>
  **After:** <screenshot, output or passing test run>

## Merge danger

**Door:** <one-way or two-way>: <why>

**Blast radius:** <one word>: <what could break>
```

- **Summary**: one or two views, each beside the sentence it supports: pseudocode for logic, a call tree for control flow, a component tree for UI structure, a shallow file tree for a refactor, a Mermaid diagram for interaction or data flow, or a `diff` of one of those trees when the point is what changed in a shape that already exists. Keep only the calls, files and boundaries the reader needs.
- **Evidence**: before and after screenshots for a visual change when the environment can take them; otherwise the test or command output that failed before and passes now.
- **Merge danger**: a two-way door is cheap to roll back; destructive or hard-to-reverse changes are one-way doors. The blast radius is what the change could break: consumers, layout, data, deploys.

On top of either:

- Quote the user's own words about what the work resolves or relates to, adding a plain explanation where needed rather than rewording them.
- Write `Closes #123` only when the PR fully resolves the issue; otherwise `Related to #123`. Link only relationships that exist.
- State exactly which checks ran; name any check that did not run, and why.

## 4. Self-review

Read every line of the diff and match every claim in the description against it. Remove secrets and `.env*` files, debug leftovers, generated or editor artifacts, unrelated formatting noise, and any behavior change the description doesn't explain. The title and first paragraph must make sense to someone who has not read the code.

The branch needs one passing run of the project's full local checks. Reuse it if it exists: for commits made since, run only the tests they affect. Otherwise commit first, then run the full checks once.

## 5. Create the pull request

Push with `git push -u <head-remote> HEAD` and save the reviewed body to `.tmp/pr-body.md`. Use the base host’s MCP `create_pull_request` tool (`github` or `forgejo` as `zakk`). If unavailable or missing a required option, verify the CLI identity and use the matching fallback below. Check for an existing PR before retrying any uncertain write.

```bash
gh pr create -R <owner>/<repo> --base <base> --head <head-owner>:<branch> \
  --title "<title>" --body-file .tmp/pr-body.md [--draft] [--reviewer <user>] [--label <name>]
tea pr create -R <host>/<owner>/<repo> --base <base> --head <head-owner>:<branch> \
  --title "<title>" --body-file .tmp/pr-body.md [--draft] [--reviewer <user>] [--label <name>]
```

Make it a draft when the user wants early feedback. Request the code owners or domain reviewers the repository names, and add labels only after confirming they exist. Delete `.tmp/pr-body.md` once the PR exists.

Return the PR URL, base and head (repository and branch), and the checks run. CI, review feedback and conflicts belong to [babysit-pr](../babysit-pr/SKILL.md), which only the user can start: suggest they run `/babysit-pr` next.
