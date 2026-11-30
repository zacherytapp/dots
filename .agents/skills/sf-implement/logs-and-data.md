# Logs and Data

Request JSON when structured output is useful. Keep data synthetic and scoped to the confirmed non-production org.

## Inspect data

```bash
sf data query --query "SELECT Id, Name FROM Account LIMIT 10" --target-org <alias>
sf data query --file query.soql --target-org <alias> --result-format csv --output-file out.csv
sf sobject describe --sobject <object> --target-org <alias> --json
```

For Tooling API objects, include every required context flag:

```bash
sf data query --query "SELECT Id FROM ApexClass WHERE Name='Foo'" \
  --use-tooling-api --target-org <alias> --json
```

Use `sf data export bulk` for large exports. Select only needed fields and use an indexed filter and sensible limit when the investigation allows it.

## Seed and clean up

Use recognizable synthetic data, never real PII. Inspect createable fields before insertion. Track created IDs and remove child records before parents. Prefer existing project seed/cleanup commands; otherwise use scoped `sf data` operations or anonymous Apex. Leave the org as you found it.

## Debug logs

Retrieving logs, trace flags, and reading log evidence follow [sf-logs-debug](../sf-logs-debug/SKILL.md) and its [CLI commands](../sf-logs-debug/references/cli-commands.md). Use the REST query-plan endpoint there when selectivity matters; row count alone does not show it.
