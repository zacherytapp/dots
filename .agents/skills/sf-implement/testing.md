# Running tests

Full Apex runs take minutes each against a daily async quota: iterate with the narrowest selector and keep `RunLocalTests` for the one final gate.

```bash
sf apex run test --tests AccountService.testCreate --target-org <alias> --wait 10 --json   # one method; repeat --tests for a set
sf apex run test --class-names AccountServiceTest --target-org <alias> --wait 10 --json   # one class
sf apex run test --suite-names RegressionSuite --target-org <alias> --wait 10 --json      # a suite
```

- Runs are asynchronous and there is no `--async` flag: pass `--wait <minutes>`, or keep the `707…` run ID and poll `sf apex get test --test-run-id <id> --target-org <alias> --json`. `--concise` shows only failures.
- Coverage comes out of a run you already spend: add `--code-coverage --output-dir ./test-results`. Org-wide coverage is `result.summary.orgWideCoverage` (a `"NN%"` string); per class, `result.coverage.coverage[]` (`numLinesCovered`, `numLinesUncovered`, `uncoveredLines`). `sf apex` has no `--coverage-formatters`, `--results-dir` or `total.lines.pct`; those are Jest's.
- Fix loop, at most three attempts: read the failure, open the test and the class under test, fix the root cause, rerun only the failing `--tests` selector.

Jest is cheap and unrationed: `npm run test:unit -- <file>` or `-- -t "<name>"`. Write Jest tests only for the component behavior the acceptance criteria cover.
