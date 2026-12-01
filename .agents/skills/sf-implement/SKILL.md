---
name: sf-implement
description: Extends Matt Pocock's implement-spec with Salesforce org confirmation, source reconciliation, scoped deploys, and Apex test rules. Use when implementing Apex, LWC, Flow, or metadata changes from a spec or tickets.
disable-model-invocation: true
---

# Implement Salesforce Work

Extend Matt Pocock's `implement-spec`: read `~/.agents/skills/implement-spec/SKILL.md` first and keep its integration branch, ticket graph, implementer subagents and finish, then apply this skill. For a single ticket, read `~/.agents/skills/implement/SKILL.md` instead. Read [boundaries.md](boundaries.md) before acting. The platform rules every ticket follows are in [sf-rules.md](sf-rules.md); test commands are in [testing.md](testing.md) and Code Analyzer in [static-analysis.md](static-analysis.md).

## 1. Confirm the org

Before the first ticket, confirm the target as in [sf-rules.md](sf-rules.md#org-confirmation) and state its alias, username, and type; an `SF_TARGET_ORG` environment variable overrides the project config. Develop and deploy only in a confirmed scratch org or sandbox; `org-context.ts` exit 3 (production or the Dev Hub) is a stop. If no allowed org exists, follow [sf-org-manage](../sf-org-manage/SKILL.md) after confirming the Dev Hub. Assign only required permission sets.

## 2. Reconcile inside the worktree

Run `sf project retrieve preview`, then retrieve only the metadata the change touches. Never use `--ignore-conflicts`. Inspect legitimate org drift and commit it separately on the branch before implementing. Stop when org and source disagree in a way the user must decide.

## 3. One org per agent

An org is shared state: two agents must never deploy to or run tests in the same org at once.

- When tickets run in parallel, give each implementer subagent its own confirmed scratch org and pass the alias in its pointers. Scratch orgs count against Dev Hub allocations, so confirm the number with the user before creating them.
- With only one org (any sandbox, or a single scratch org), work the frontier sequentially.
- Run the final gate on the integration branch against the primary confirmed org.

## 4. Implement each ticket

Follow project conventions, ADRs, Code Analyzer configuration, [code-conventions.md](code-conventions.md), and the glossary. Design deep modules (call the Skill tool with `codebase-design`), passing callout and gateway dependencies in so tests can stub them with `Test.createStub`. Deploy dependencies in the [deploy order](sf-rules.md#deploy-order), scoped with `--source-dir`, `--metadata` or `--manifest`.

Iterate with focused Apex tests, Jest, lint, and Code Analyzer. Never run `RunLocalTests` per ticket. Before each ticket commit, list the platform risks on its uncommitted lines and fix or justify each hit:

```bash
node ~/.agents/skills/sf-review-code/scripts/scan.ts HEAD
```

## 5. Tests and data

Build each ticket test-first with `tdd`, meeting [sf-rules Tests](sf-rules.md#tests). Seed only recognizable synthetic data (never real PII), preferring the project's seed scripts; track created IDs and delete them, children before parents, when done. Debug logs go through [sf-logs-debug](../sf-logs-debug/SKILL.md).

## 6. Final gate and deploy

Once, on the integration branch, dry-run with coverage, then deploy the same scope:

```bash
sf project deploy start --dry-run --source-dir force-app \
  --test-level RunLocalTests --target-org <alias> --json
sf project deploy start --source-dir force-app --target-org <alias> --json
```

Never use `sf project deploy validate` or `quick`; they are the production quick-deploy workflow. Never deploy past failed tests or unresolved conflicts.

## 7. Finish

Report the integration branch, commits, and tickets completed, plus the target orgs, the drift commit, test and coverage results, and the dry-run result. Delete scratch orgs created for parallel tickets only after retrieving their changes and with the user's confirmation.

Never deploy to production, build or promote packages, or create, review, or merge the PR.
