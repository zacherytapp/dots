# Salesforce rules

The one source for the platform rules the Salesforce skills share. Each skill links the section it applies; the repository's documented conventions win where they are stricter.

## Org confirmation

Confirm the org before the first command that touches it:

```bash
node ~/.agents/skills/sf-implement/scripts/org-context.ts [--target-org <alias>]
```

It prints the alias, username, org ID, type (`scratch`, `sandbox`, `devhub` or `production`) and the default Dev Hub, from the `sf` CLI's local org list. It exits 3 for a production org or a Dev Hub: a stop for anything that writes (deploys, test runs, data, permission sets), and read-only queries only for the review skills. Exit 2 means the alias is unknown or no default org is set. Pass `--target-org <alias>` on every later `sf` command; change the default `target-org` or `target-dev-hub` config only when the user asks, and never while other agents share the machine.

## Deploy order

Dependent metadata deploys in this order, or references fail: **objects and fields → permission sets → Apex → Flows as Draft → Flow activation**. Apex handlers deploy before the triggers that call them, and Apex before the LWC that imports it.

## Governor limits

Per transaction; confirm edge cases with [sf-docs](../sf-docs/SKILL.md) before asserting one.

| Limit                  | Synchronous | Asynchronous |
| ---------------------- | ----------- | ------------ |
| SOQL queries           | 100         | 200          |
| Rows retrieved by SOQL | 50,000      | 50,000       |
| DML statements         | 150         | 150          |
| Rows processed by DML  | 10,000      | 10,000       |
| CPU time               | 10,000 ms   | 60,000 ms    |
| Heap size              | 6 MB        | 12 MB        |
| Callouts               | 100         | 100          |

A finding names the limit this change pressures and where, with the cardinality that crosses it: a trigger receives up to 200 records per chunk.

## Recursion

Guard re-entry with an idempotent state transition or tracking keyed by record ID and operation, justified by the actual order of execution. A transaction-wide static Boolean skips the valid later chunks of a bulk operation, so it does not count as a guard.

## Security

Entry-point classes declare their sharing (`with sharing`, `inherited sharing`, or a commented `without sharing`). User-facing reads and writes enforce CRUD and FLS with user mode (`WITH USER_MODE`, `AccessLevel.USER_MODE`) or `Security.stripInaccessible`; a sharing keyword alone does not. Dynamic SOQL binds its input. Credentials live in Named Credentials, IDs and business values in Custom Metadata or Custom Labels.

## Tests

- **Assertions:** use the `System.Assert` class for every new or changed assertion, expected value first, with a message. Leave assertions in untouched tests as they are. A changed or added `System.assert`, `System.assertEquals` or `System.assertNotEquals` is a review blocker.

  | Legacy                                  | `Assert`                                                            |
  | --------------------------------------- | ------------------------------------------------------------------- |
  | `System.assert(cond, msg)`              | `Assert.isTrue(cond, msg)` / `Assert.isFalse(cond, msg)`            |
  | `System.assertEquals(expected, actual)` | `Assert.areEqual(expected, actual, msg)`                            |
  | `System.assertNotEquals(other, actual)` | `Assert.areNotEqual(other, actual, msg)`                            |
  | `assertEquals(null, x)`                 | `Assert.isNull(x, msg)` / `Assert.isNotNull(x, msg)`                |
  | none                                    | `Assert.isInstanceOfType(obj, Type.class, msg)`, `Assert.fail(msg)` |

- **Isolation:** tests create their own data (`@TestSetup` for shared rows) and run with `SeeAllData=false`, the default; a platform-only dependency that forces `true` states its reason. Every callout path is mocked with `Test.setMock` and an `HttpCalloutMock`, since CI has no network.
- **Risk-driven cases,** each only when the change introduces the risk: a bulk test at the cardinality that crosses the limit at risk; `System.runAs` with a restricted user when sharing, CRUD or FLS changes; a negative test when failure handling changes; async work asserted after `Test.stopTest()`.
- **Coverage:** each changed class meets the repository's bar, 75% at minimum (the production deploy floor), through behavior tests. Coverage past the bar is not a goal; tests that only raise it are bloat.
