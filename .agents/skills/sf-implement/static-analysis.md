# Static analysis

The repository's `code-analyzer.yml`, PMD ruleset, ESLint and Prettier config are strict inputs; format and lint only the files the change touches. Scan the diff's Salesforce files:

```bash
sf code-analyzer run --rule-selector Recommended --target "<comma-separated changed files>" --view table
```

- `sf scanner run` is retired; its `--format`, `--engine` and `--category` flags error.
- Selectors combine an engine (`pmd`, `eslint`, `cpd`, `retire-js`, `sfge`), category, rule or severity `1`–`5` (1 is critical), with `:` for AND and `,` for OR: `pmd:Security`, `(pmd,eslint):Security`. `--severity-threshold 2` makes a gate fail.
- SFGE compiles every class in `--workspace`, not just `--target`: pass `--workspace force-app` and expect 10–20 minutes.
- A misspelled rule name in a selector or `code-analyzer.yml` is silently ignored, so zero violations on a suspicious selector usually means a bad name. Check it with `sf code-analyzer rules --rule-selector <selector>`.
- Keep runs scoped to the diff with `--view table`; the results JSON can pass 10 MB.
