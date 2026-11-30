---
name: sf-org-manage
description: Create Salesforce scratch orgs and snapshots, and open orgs through the sf CLI. Use when asked to spin up an org, take a snapshot, open an org, or get its URL. Not for switching defaults or deploying metadata.
metadata:
  version: "1.1"
  minApiVersion: "60.0"
  cliTools:
    - tool: ["sf"]
      semver: ">=2.0.0"
---

# Manage Salesforce Orgs

Run these operations directly rather than generating scripts for the user. Use the `sf` CLI; request `--json` when the command supports it and structured output is useful. Streaming or browser-opening commands need not use JSON.

## Create a scratch org

**1. Pick one creation source** from the request; `--edition`, `--snapshot` and `--source-org` are mutually exclusive, and any of them overrides the same field in a definition file:

| Signal                               | Source                                                             |
| ------------------------------------ | ------------------------------------------------------------------ |
| "definition file", or a `.json` path | `--definition-file <path>`                                         |
| "snapshot", "from snapshot"          | `--snapshot <name>`, from the same Dev Hub                         |
| "org shape", "source-org"            | `--source-org <id>`, the 15-character ID `sf org list shape` shows |
| none of the above                    | see below                                                          |

With no signal, look for a definition file — `ls config/project-scratch-def.json config/scratch-def.json 2>/dev/null | head -1`. Use it if found, otherwise fall back to `--edition developer`. Partner editions need a Partner Business Org as the Dev Hub.

**2. Confirm a Dev Hub** with `sf config get target-dev-hub --json`. If none is set, stop and ask the user which Dev Hub to use, and advise `sf org login web --set-default-dev-hub`.

**3. Create it:**

```bash
sf org create scratch <source-flag> --target-dev-hub <alias> --alias <name> --json
```

Add when asked: `--duration-days <n>` (default 7, max 30), `--set-default`, `--no-track-source` (CI/CD), `--wait <minutes>` (default 5, minimum 2).

The command blocks until the org is ready: a result with `username` and `orgId` means it is created, authenticated and usable, so go straight on to the next step rather than polling `sf org list`. Exit 69 means it timed out; run the `resumeCommand` from the error's `data` (`sf org resume scratch --job-id <2SR-id> --json`).

**4. Report** the alias, username, and org ID from the result.

Errors: "Snapshot not found" → list them with `sf org list snapshot --target-dev-hub <alias>`. "No default Dev Hub" or `NamedOrgNotFoundError` → `sf org login web --set-default-dev-hub`. "The org could not be created" → check the Dev Hub's scratch org allocations and licensing.

## Create a snapshot

Needs an active scratch org as the source (ID or alias) and a snapshot name unique in the Dev Hub. Use the Dev Hub the user names, else the default from `sf config get target-dev-hub --json`. Put a git tag or commit SHA in the description so the snapshot's contents can be traced.

```bash
sf org create snapshot --source-org <orgId-or-alias> --name <SnapshotName> \
  [--description "<desc>"] --target-dev-hub <devHub> --json
```

It returns `SnapshotId` and `Status`; report both. Creation finishes asynchronously: check it with `sf org get snapshot --snapshot <name> --target-dev-hub <devHub> --json`. Use the snapshot through `--snapshot <name>` or the definition file's `snapshot` field.

Errors: `NOT_FOUND` → the Dev Hub doesn't have the snapshot feature enabled. "Snapshot name already exists" → pick a different name.

## Open an org

| Goal                    | Command                                   |
| ----------------------- | ----------------------------------------- |
| Default org             | `sf org open --json`                      |
| Specific org            | `sf org open --target-org <alias> --json` |
| Specific browser        | `sf org open --browser chrome --json`     |
| Incognito               | `sf org open --private --json`            |
| Navigate to a path      | `sf org open --path '<path>' --json`      |
| URL only, don't open    | `sf org open --url-only --json`           |
| Open supported metadata | `sf org open --source-file <path> --json` |

`--source-file` opens ApexPage, FlexiPage, Flow and Agent metadata in their builders once deployed; `--path` and `--source-file` are mutually exclusive. Setup paths are in [opening-org.md](references/opening-org.md).

Errors: "no target org" → specify `--target-org <alias>` or, only when the user wants a default change, run `sf config set target-org <alias>`. Auth error → `sf org login web --alias <alias>`.

## References

| File                                                                | Read when                                                              |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [definition_file_options.md](references/definition_file_options.md) | Configuring org features, settings, or advanced definition file fields |
| [edition_types.md](references/edition_types.md)                     | Choosing between editions or explaining the differences                |
| [opening-org.md](references/opening-org.md)                         | Opening a setup page, list view, or other Lightning path               |
