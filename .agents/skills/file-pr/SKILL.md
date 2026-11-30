---
name: file-pr
description: Creates clear pull requests on GitHub and Forgejo/Gitea. Use when the user asks to open, create, or file a pull request.
disable-model-invocation: false
user-invocable: true
---

# File a Pull Request

Package committed work into a pull request that is easy to understand, review, and merge.

## 1. Prepare the branch

- Read the user's request, repository instructions, and pull request template.
- Pick the host CLI and remotes as [pr-host](../pr-host/SKILL.md) describes: the **base remote** is the one whose URL is the repository the PR targets, the **head remote** is one you can push to, and they differ on a fork. Resolve the base branch from the host (`gh repo view --json defaultBranchRef`, `gt repo view --json default_branch`) unless the user names another. Fetch the base remote, then inspect `<base-remote>/<base>..HEAD`.
- Review the full diff and confirm the branch holds only the intended work.
- Rebase or merge the current base by project convention; ask before rewriting shared history. Squash fixup commits.

Done when the branch is current with the base and its diff is exactly the intended change.

## 2. Write the title

Use the repository's format, else the Conventional Commits fallback in [review-and-commit](../review-and-commit/SKILL.md) as `<type>(<scope>): <plain-language outcome>`, e.g. `fix(shared): prevent duplicate checkout submissions`. The text after the prefix names the outcome a reader cares about, in plain words.

## 3. Write the description

Use the repository's PR template when there is one; otherwise follow Matt Pocock's `pr` skill. On top of either:

- Quote the user's own words about what the work resolves or relates to, adding a plain explanation where needed rather than rewording them.
- Write `Closes #123` only when the PR fully resolves the issue; otherwise `Related to #123`. Link only relationships that exist.
- State exactly which checks ran; name any check that did not run, and why.

## 4. Self-review

- Read every line of the diff and match every claim in the description against it.
- Remove debug output, stale TODOs, commented-out code, secrets, `.env` files, and accidental changes.
- Run the project's tests, type checks, and lint as its docs and scripts define them. Report only checks that ran.

Done when the title and first paragraph make sense to someone who has not read the code.

## 5. Create the pull request

Push with `git push -u <head-remote> HEAD`, save the reviewed body to `$body_file`, and create the PR with the host's CLI. `$head` is the branch name, or `OWNER:BRANCH` when it lives on a fork.

```bash
# GitHub
gh pr create --repo "$base_repo" --base "$base" --head "$head" \
  --title "$title" --body-file "$body_file"

# Forgejo or Gitea; --yes skips gt's confirmations, --json url prints the new PR's URL
gt pr create --remote "$base_remote" --base "$base" --head "$head" \
  --title "$title" --body-file "$body_file" --yes --json url
```

Request the code owners or domain reviewers the repository names, and add labels only after confirming they exist. Use a draft when the user wants early feedback.

Return the PR URL, base and head (repository and branch), and the checks run. CI, review feedback and conflicts belong to [babysit-pr](../babysit-pr/SKILL.md); hand off to it when the user asks or when the caller runs the full PR lifecycle.
