---
name: implement-pr-fixes
description: Fixes a PR's review feedback with implementer subagents, gets CI green, and posts an issues-addressed comment. Use when addressing review comments or requested changes on a GitHub, Forgejo or Gitea PR, including Salesforce PRs.
disable-model-invocation: true
---

# implement-pr-fixes

Run Matt Pocock's `implement-spec` against a PR's review feedback, get CI green, then report back on the PR.

## 1. Load the PR

If the PR isn't identified, ask which one. Load it with `node ~/.agents/skills/pr-host/scripts/pr.ts context "$PR"` ([pr-host](../pr-host/SKILL.md)): it picks the host CLI, gives the base and head remotes and refs, the head SHA, failing checks and unresolved threads, and exits 4 when no CLI is logged in to the host. Use the worktree that already holds the head branch, or create one from the fetched head in `.worktrees/`, and confirm it matches `head.sha`.

Build the **worklist**: every unresolved review thread and requested change, including each finding in the [review-code](../review-code/SKILL.md) comment. Blockers are mandatory; take nits only when cheap and low-risk. Settle ambiguous or out-of-scope feedback with the user before writing code. Done when every worklist item has an unambiguous fix.

## 2. Implement with implement-spec

Read `~/.agents/skills/implement-spec/SKILL.md` and follow it, with the PR standing in for the spec:

- **Tickets** are the worklist items. Group items that touch the same files into one ticket so parallel implementers don't conflict.
- **Integration branch** is the PR head branch in its existing worktree. Skip creating a branch or draft PR (its step 3) and resolving tickets (step 8); no issue tracker setup is needed.
- **Code review** (its step 7): read `~/.agents/skills/code-review/SKILL.md` by path, since the bare name can resolve to Claude Code's built-in review, and use the PR head SHA you started from as the fixed point so it reviews only the fixes.
- **Salesforce:** implementers follow [sf-implement](../sf-implement/SKILL.md) in the PR's existing scratch org or sandbox, one at a time since they share the org. Keep the default target org as it is. If the org can't be identified or reached, stop and ask.

Done when every ticket is merged into the PR branch, the `code-review` findings from implement-spec are fixed, and the repo's local checks pass (for Salesforce, also a dry-run deploy to the PR's org).

## 3. Get CI green

Push normally to `head.remote` and `head.ref`; never force-push. Wait on the required checks for the pushed commit:

```bash
node ~/.agents/skills/pr-host/scripts/pr.ts checks "$PR" --wait --sha "$(git rev-parse HEAD)"
```

For each name in `failing`, read its logs (`gh run view <run-id> --log-failed`, or `gt run logs <run-id> --failed`), reproduce it locally, fix the code through a fresh implementer subagent, and push again. A failure the PR didn't cause (flake, infra) gets one rerun, then goes in the report. Stop after three rounds and report what's still red. Done when the command exits 0 on the head SHA.

## 4. Report back

Write the comment from [issues-addressed-template.md](issues-addressed-template.md), one row per worklist item plus deferred items with reasons, and post it so reruns update it in place:

```bash
node ~/.agents/skills/pr-host/scripts/pr.ts comment "$PR" \
  --marker implement-pr-fixes:issues-addressed --body-file .tmp/issues-addressed.md
```

Then request re-review through the host CLI. The requested-changes review state is the reviewer's to clear. Add a `ready-for-review` label only if the repo uses one.
