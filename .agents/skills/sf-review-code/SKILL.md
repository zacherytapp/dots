---
name: sf-review-code
description: Extends review-code with governor limits, bulk safety, security, tests, and platform-capability checks. Use when reviewing Salesforce PRs, Apex, triggers, LWC, Flow, metadata, integrations, or architecture changes.
---

# Salesforce Code Review

Extend [review-code](../review-code/SKILL.md): read it first and keep its `code-review` basis (fixed point, evidence bar, Standards and Spec axes) and its recording step, then add the Salesforce axis below. Record with [review-comment-template.md](review-comment-template.md) as the body.

## Scope

Review is read-only. Never deploy, retrieve into the PR branch, or change org data. Confirm an org as in [sf-rules.md](../sf-implement/sf-rules.md#org-confirmation) before running tests against it; on a production org or Dev Hub, only read-only queries.

Review only the diff since `code-review`'s fixed point, but inspect callers, automation, metadata, and existing utilities needed to establish transaction-wide behavior. Treat Apex, Flow, triggers, invocable actions, and downstream automation as one governor-limit and order-of-execution surface.

Run the **Salesforce axis** as a third independent axis beside the Standards and Spec axes, in a parallel subagent when the harness supports one. It applies [checklist.md](checklist.md), organized around Well-Architected: Trusted, Easy, Adaptable, with the platform rules in [sf-rules.md](../sf-implement/sf-rules.md).

Every finding must cite concrete code and explain the failing cardinality, limit, permission boundary, transaction behavior, or platform capability. Do not flag a keyword from grep without tracing its execution context.

## Mandatory Investigation

1. Read `AGENTS.md`, project conventions, `sfdx-project.json`, Code Analyzer config, and relevant metadata.
2. Search the diff and transitive paths for SOQL, SOSL, DML, callouts, async enqueues, event publication, email, and expensive describe operations inside explicit or hidden loops.
3. Trace entry points with 0, 1, and bulk records. Include trigger batches, Flow collections, API batches, batch scopes, and recursive automation.
4. List candidates on the added lines with `node ~/.agents/skills/sf-review-code/scripts/scan.ts <fixed-point>`: legacy assertions, SOQL, DML, dynamic SOQL, callouts, sharing, hard-coded IDs, URLs and secrets, `SeeAllData`, static Boolean guards, `innerHTML`, and Flow elements without fault paths. A changed or added `System.assert*` is a blocker (sf-rules Tests); trace every other candidate.
5. Before accepting any new helper, framework, wrapper, parser, iterator, result type, security utility, retry mechanism, or async abstraction, search the repo and the current official Apex/API reference for an existing Salesforce capability. Record the candidates checked. Prefer the platform primitive unless the PR proves a material gap.
6. Run project checks. If Salesforce Code Analyzer is available, scan changed Salesforce files with the repository config and `Recommended` rules. Verify exact rule names before selecting individual PMD/SFGE rules. Treat tools as evidence, not a substitute for transaction tracing.
7. Inspect tests for observable assertions and for bulk cardinality, negative paths, permissions, partial failure, recursion, and async completion where the change introduces those risks. Coverage alone is not evidence; flag test bloat too.

Code Analyzer on the changed files: `sf code-analyzer run --rule-selector Recommended --target "<changed-files>" --view table`.

## Verdict

Presumptive blockers include SOQL/SOSL/DML or another limit-consuming operation in a per-record loop; a scalar-only bulk entry path; missing sharing/CRUD/FLS enforcement at a user boundary; injection or secret exposure; `System.assert*`; untested bulk or security behavior; swallowed partial failures; and reinventing a suitable Salesforce or repository capability.

Waive only with code-proven bounded cardinality or a documented platform constraint, not “this normally handles one record.” Avoid demanding needless frameworks, selector layers, recursion flags, or abstractions.

Ground disputed Salesforce guidance in [sources.md](sources.md).
