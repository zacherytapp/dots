---
name: sf-scratch-org-cleanup
description: Evaluates scratch orgs conservatively and deletes only user-confirmed targets. Use when the user asks to clean up, remove, delete, or prune scratch orgs.
metadata:
  version: "1.2"
  minApiVersion: "60.0"
  cliTools:
    - tool: ["sf"]
      semver: ">=2.0.0"
---

# Scratch Org Cleanup

## 1. Inventory

Fetch the repository's base remote so merged branches are current, then run:

```bash
node ~/.agents/skills/sf-scratch-org-cleanup/scripts/orgs.ts inventory [--recent-days 7] [--remote <name>] [--json]
```

It lists every scratch org from `sf org list --all` (expired ones included) with age, days since last use, expiry and default flags, and whether a branch named like the alias has landed on the remote's real default branch. It classifies each from the most conservative row that applies:

| Evidence                                                                 | Recommendation             |
| ------------------------------------------------------------------------ | -------------------------- |
| Current default org                                                      | **keep**                   |
| Expired                                                                  | **expired candidate**      |
| Used or created recently, `lastUsed` unknown, branch unmerged or unknown | **keep**                   |
| Active and older, no recent use, the exact alias branch merged           | **candidate after review** |

## 2. Add context the script can't see

Search the tracker for the alias, branch or issue identifiers. An open related issue keeps the org; no hit, an unreachable tracker or a loose keyword match is neutral. An alias, namespace or Dev Hub match suggests ownership but never proves an org unused. Promote a **keep** to **candidate after review** only on the user's independent evidence that it is unused.

## 3. Report

Show the script's table with your added evidence and its summary line, and state that nothing has been deleted. An active org is at most a candidate after review, never safe to delete.

## 4. Delete only confirmed targets

Delete only orgs the user named explicitly in their confirmation, expired ones included. Never infer consent from a classification. When a named org is the current default, ask whether to choose another default or unset it; never change the default implicitly.

```bash
node ~/.agents/skills/sf-scratch-org-cleanup/scripts/orgs.ts delete <alias-or-username>[=<orgId>]...
```

It rechecks every target against a fresh list and deletes nothing when any is missing, not a scratch org, the default, or a different `orgId` than given. Report each result and the `remaining` count.
