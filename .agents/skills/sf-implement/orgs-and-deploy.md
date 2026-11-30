# Orgs, Reconcile, and Deploy

This skill works only with scratch orgs and sandboxes. It does not deploy production, build packages, create package versions, or perform quick deploys. See the [implementation boundaries](boundaries.md).

Request JSON when a command supports it and structured output is useful.

## Confirm the target

Confirm the org as in [sf-rules.md](sf-rules.md#org-confirmation). `SF_TARGET_ORG` can override project configuration.

## Create or open an org

Creating scratch orgs and snapshots, and opening orgs or metadata in the browser, follow [sf-org-manage](../sf-org-manage/SKILL.md). Assign only required permission sets.

## Reconcile inside the feature worktree

```bash
sf project retrieve preview --target-org <alias> --json
sf project retrieve start --metadata 'ApexClass:Account*' --target-org <alias> --json
sf project retrieve start --source-dir <package-path> --target-org <alias> --json
sf project retrieve start --manifest manifest/package.xml --target-org <alias> --json
```

Retrieve only affected metadata after the worktree exists. Inspect source conflicts; never bulldoze them with `--ignore-conflicts`. Commit legitimate drift separately on the feature branch.

## Deploy to scratch orgs and sandboxes

```bash
# Iteration
sf project deploy start --source-dir <scoped-source> --target-org <alias> --json

# Final non-production validation
sf project deploy start --dry-run --source-dir force-app \
  --test-level RunLocalTests --target-org <alias> --json

# Deploy the same scope after a successful dry run
sf project deploy start --source-dir force-app --target-org <alias> --json
```

Do not use `sf project deploy validate`; that command creates a production quick-deploy job and is not the sandbox validation workflow. Never proceed past failing tests or unresolved retrieve conflicts.

Deploy dependencies in the [deploy order](sf-rules.md#deploy-order). Scope non-source-tracked targets with `--source-dir`, `--metadata`, or `--manifest`.
