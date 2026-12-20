---
name: file-pr
description: Creates clear pull requests on GitHub and Forgejo. Use when the user asks to open, create, or file a pull request.
---

# File a Pull Request

## 1. Prepare the branch

- Read the user's request, repository instructions, and pull request template.
- Resolve the **base remote** (the repository the PR targets) and its default branch with `node ~/.agents/skills/pr-host/scripts/pr.ts base` ([pr-host](../pr-host/SKILL.md)), unless the user names another base. The **head remote** is one you can push to; the two differ on a fork. Fetch the base remote, then inspect `<base-remote>/<base>..HEAD`.
- Confirm the diff holds only the intended work. Rebase or merge the current base by project convention, asking before rewriting shared history, and squash fixup commits.

When this step creates a worktree or branch, create it with `git worktree add --no-track -b <branch> .worktrees/<name> <base>` so it doesn't track the base, then publish with `git push -u origin <branch>`.

## 2. Write the title

Use the repository's format, else the [Conventional Commits fallback](../review-and-commit/SKILL.md#conventional-commits-fallback), with the text after the prefix naming the outcome a reader cares about in plain words.

## 3. Write the description

Use the repository's PR template when there is one; otherwise follow `mattpocock-skills:pr`. On top of either:

- Quote the user's own words about what the work resolves or relates to, adding a plain explanation where needed rather than rewording them.
- Write `Closes #123` only when the PR fully resolves the issue; otherwise `Related to #123`. Link only relationships that exist.
- State exactly which checks ran; name any check that did not run, and why.

## 4. Self-review

Read every line of the diff and match every claim in the description against it. Clean it up as [review-and-commit](../review-and-commit/SKILL.md) reviews a commit, and run the project's tests, type checks and lint. The title and first paragraph must make sense to someone who has not read the code.

## 5. Create the pull request

Push with `git push -u <head-remote> HEAD`, save the reviewed body to a file, and create the PR; `--head` is the branch, or `OWNER:BRANCH` when it lives on a fork, and `--draft` marks it a draft when the user wants early feedback:

```bash
node ~/.agents/skills/pr-host/scripts/pr.ts create --remote "$base_remote" --base "$base" \
  --head "$head" --title "$title" --body-file "$body_file"
```

Request the code owners or domain reviewers the repository names, and add labels only after confirming they exist.

Return the PR URL, base and head (repository and branch), and the checks run. CI, review feedback and conflicts belong to [babysit-pr](../babysit-pr/SKILL.md); hand off to it when the user asks or when the caller runs the full PR lifecycle.
