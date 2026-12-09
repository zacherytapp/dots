---
name: implement-pr-fixes
description: Fixes a PR's review feedback with implementer subagents, gets CI green, and posts an issues-addressed comment. Use when addressing review comments or requested changes on a GitHub, Forgejo or Gitea PR, including Salesforce PRs.
disable-model-invocation: true
---

# implement-pr-fixes

Run Matt Pocock's `implement-spec` against a PR's review feedback, get CI green, then report back on the PR.

## 1. Load the PR

Pick the PR and load it ([pr-host](../pr-host/SKILL.md)):

```bash
PR_TS=~/.agents/skills/pr-host/scripts/pr.ts
node "$PR_TS" context "$PR"   # state, base, head, unresolved threads as excerpts
node "$PR_TS" reviews "$PR"   # every review in full, as files under .tmp/pr-<n>/
```

Use the worktree that already holds the head branch, or create one from the fetched head in `.worktrees/`, and confirm it matches `head.sha`.

Build the **worklist** from the review files, read in full: every finding and inline comment in each reviewer's newest review and in any review the user linked (a [review-code](../review-code/SKILL.md) report posted as a plain comment counts as one), plus every unresolved thread. Give each item its **class**: the rule it breaks, quoted from the reviewer's citation of the standard or spec, so a fix covers the rule and not only the site the reviewer named. Blockers are mandatory; take nits only when cheap and low-risk. Settle ambiguous or out-of-scope feedback with the user before writing code. Done when every worklist item has a class and an unambiguous fix.

## 2. Implement with implement-spec

Before the first fix:

- **Freshness.** With `BASE_REMOTE` and `BASE` from `context`'s `base.remote` and `base.ref`, `git fetch "$BASE_REMOTE" "$BASE"`. When `FETCH_HEAD` has commits the branch lacks, `git merge FETCH_HEAD` (resolving conflicts as [babysit-pr](../babysit-pr/SKILL.md) step 4 does) and run the local checks, in every round: the fixes then meet the rules the reviewer applies today, and the final merge stays small. The resulting `HEAD` is the round's **start SHA**.
- **Handoff.** Write the worklist with its classes, and each ticket's text, to the project's `.tmp/` once and give implementers those paths instead of the PR URL or the worklist inline. Create any extra worktree and claim worktrees as [worktrees](../../../.claude/rules/worktrees.md) says.

Read `~/.agents/skills/implement-spec/SKILL.md` and follow it, with the PR standing in for the spec:

- **Tickets** are the worklist items, one per class. Group classes that touch the same files into one ticket so parallel implementers don't conflict.
- **Integration branch** is the PR head branch in its existing worktree. Skip creating a branch or draft PR (its step 3) and resolving tickets (step 8); no issue tracker setup is needed.
- **Code review** (its step 7) is two reviews. Read `~/.agents/skills/code-review/SKILL.md` and run it with the start SHA as the fixed point, so it reviews the fixes. Then run the **class review**: a fresh subagent takes the worklist's classes and reads the whole branch as the PR's reviewer will, `git diff "$BASE_REMOTE/$BASE"...HEAD`, and lists every instance of each class still in it.
- **Salesforce:** implementers follow [sf-implement](../sf-implement/SKILL.md) in the PR's existing scratch org or sandbox, one at a time since they share the org. Keep the default target org as it is. If the org can't be identified or reached, stop and ask.

Per ticket:

- **Fix the class.** Find every instance of the ticket's class in `git diff "$BASE_REMOTE/$BASE"...HEAD` and fix them all in the same change; an instance of a blocker's class is a blocker, and stays only when the user agrees to leave it. Instances in code the PR leaves untouched are fixed when cheap, else listed in the report. A change that extracts a helper converts every call site of the old shape.
- **Spec fixes** come with a test written from the spec sentence, using the spec's default values.
- **Allow lists.** Adding an entry to a lint or glossary allow list needs the maintainer's approval: ask, naming the file and the one string it exempts, and fix the code instead when they decline.
- **Deferred nits** go in the report with a reason each.

Done when every ticket is merged into the PR branch, the `code-review` findings are fixed, the class review lists no instance of a blocker's class beyond those the user agreed to leave, and the repo's local checks pass (for Salesforce, also a dry-run deploy to the PR's org).

## 3. Get CI green

Push normally to `head.remote` and `head.ref`; never force-push. Wait on the required checks for the pushed commit with `node "$PR_TS" checks "$PR" --wait`.

For each name in `failing`, read its logs (`gh run view <run-id> --log-failed`, or `gt run logs <run-id> --failed`), reproduce it locally, fix the code through a fresh implementer subagent, and push again. A failure the PR didn't cause follows the project's rule for flaky and gate-only failures (its `AGENTS.md` or contributing docs). Where the project has none, rerun it once and file an issue with the test name, command and failure output, so the next session finds a known flake instead of rediscovering it; the report links the issue. Stop after three rounds and report what's still red. Done when the command exits 0 on the head SHA.

## 4. Report back

Write the comment from [issues-addressed-template.md](issues-addressed-template.md), one row per worklist item plus every deferred nit with its reason and every class instance left in place with who agreed to it, and post it so reruns update it in place:

```bash
node "$PR_TS" comment "$PR" \
  --marker implement-pr-fixes:issues-addressed --body-file .tmp/issues-addressed.md
```

Then request re-review through the host CLI. The requested-changes review state is the reviewer's to clear. Add a `ready-for-review` label only if the repo uses one.

End your reply to the user with the PR's status in one line: the pushed SHA, the CI state, and who the PR now waits on, for example "Pushed `abc1234`, CI green, waiting on `<reviewer>` to re-review; this round is finished."
