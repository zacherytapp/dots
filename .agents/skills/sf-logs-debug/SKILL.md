---
name: sf-logs-debug
description: Diagnoses Salesforce Apex debug logs from concrete execution evidence. Use when a debug log, governor limit, Apex stack trace, slow SOQL, CPU pressure, or heap pressure needs root-cause analysis. Not for running tests or implementing fixes.
metadata:
  version: "4.0"
  cliTools:
    - tool: ["sf"]
      semver: ">=2.0.0"
---

# Diagnose Salesforce Apex Logs

Diagnose from evidence and explain the remediation direction; implementation belongs to [sf-implement](../sf-implement/SKILL.md) and test runs to the caller.

## Gather

Confirm the target org as in [sf-rules.md](../sf-implement/sf-rules.md#org-confirmation); on production or a Dev Hub, only read. Identify the failing transaction or user flow, time window, and the relevant user, record or request ID. Change trace flags or delete logs only with explicit authorization: `TraceFlag`, `DebugLevel` and `ApexLog` are Tooling API objects, so every `sf data` command on them needs `--use-tooling-api`.

## Digest the log

```bash
node ~/.agents/skills/sf-logs-debug/scripts/log-digest.ts --log-id <07L-id> --target-org <alias>   # or --number N, or --file <path>
```

It saves the log under `.tmp/logs` and prints its completeness and entry point, each `EXCEPTION_THROWN` and `FATAL_ERROR` with its stack and context, the last `CUMULATIVE_LIMIT_USAGE` as used/limit/percent, and SOQL, DML and callout counts by source line. Then read the log around each lead.

## Diagnose

1. **Failures:** walk the full user-code and automation path behind each exception; the line in a stack trace can be a downstream symptom.
2. **Limits:** read usage against the sync or async [governor limits](../sf-implement/sf-rules.md#governor-limits) of the transaction type. A limit snapshot includes work done before the visible code path, so attribute cost only where surrounding events support it.
3. **Expensive work:** correlate SOQL, DML, method, heap, Flow, workflow and callout events with source lines. A count repeated at one line is a lead, not proof of a loop: establish the repeated execution path. Apex logs emit no `LOOP_*` or `ITERATION_*` events. Selectivity needs the query plan, not a row count: `sf api request rest '/services/data/vXX.X/query/?explain=<url-encoded-soql>' --target-org <alias>`.
4. **Classify:** Critical for runtime failure or hard-limit or corruption risk; Warning for evidence-backed near-limit or slow paths; Info otherwise.

## Evidence rules

- Cite exact log events and their context for every finding, and separate proven causes from hypotheses that need another capture.
- Missing end events mean truncation or abrupt termination; never fabricate the omitted path. Logs cap at 20 MB, so lower noisy categories and recapture the smallest useful transaction.
- A zero-row single-record SOQL assignment throws `QueryException`, which safe navigation does not prevent; a later null dereference is a separate diagnosis.
- Confirm version-sensitive limits, event semantics and retention against official documentation through [sf-docs](../sf-docs/SKILL.md).

Report what, where, why, evidence, severity, remediation direction, and how the caller can verify a fix.
