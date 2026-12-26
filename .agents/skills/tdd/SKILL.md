---
name: tdd
description: Drive changes with red-green-refactor. Use when adding logic, changing behavior, fixing bugs or writing tests, including inline examples.
---

Follow nearby tests and the repo’s focused and full test commands. Skip changes with no behavioral impact.

For each behavior:

1. **Red.** Write one test through the public interface. For bugs, reproduce the reported failure. Run it and verify the expected assertion fails. Fix setup errors or an unexpected pass before proceeding.
2. **Green.** Make the smallest change that passes. Rerun the test.
3. **Refactor.** Simplify while keeping tests green.

Choose the smallest realistic test. Assert observable outcomes. Prefer real collaborators, faking slow or external boundaries. Check UI changes in a browser.

While working, run only the affected tests. Run the project's full checks once, before handoff, or leave that to the caller when another skill or agent owns the branch. Never weaken or skip tests to pass. Report failures, coverage drops and anything unverified. If execution is unavailable, show the test before the change and label both unrun.
