# Quality Gate Checks

The gate applies the same rubric as review, [sf-review-code/checklist.md](../sf-review-code/checklist.md), with the platform rules in [sf-rules.md](../sf-implement/sf-rules.md), and adds three things review leaves out: a severity per finding, the order-of-execution inventory, and deploy readiness.

## Phase 1: Issue compliance

Only when the related issue lists acceptance criteria or deliverables; otherwise `SKIP`.

- **Completion:** every class, trigger, Flow, LWC and metadata item the issue names exists, and each criterion is met by the code (PASS or FAIL per criterion).
- **Scope drift:** trace each changed file to the issue. Tests for delivered code are in scope; a helper the issue doesn't call for is flagged for review; an unrelated change is flagged as unrelated.

## Phases 2–3: Find and grade

1. List candidates on the change's added lines:

   ```bash
   node ~/.agents/skills/sf-review-code/scripts/scan.ts <base>
   ```

2. Apply every section of the checklist to the changed files and the callers, automation and metadata they run with. Scan output and checklist items are leads: a finding is recorded only after its execution context is traced and cited as `path:line`.
3. Grade each finding with the table below; one that fits no row takes the severity its concrete impact earns.

### Severity

| Severity     | Definition                                                                                                           | Blocks deploy |
| ------------ | -------------------------------------------------------------------------------------------------------------------- | ------------- |
| **CRITICAL** | Fails at production scale or exposes data: a limit hit in bulk, a security hole at a user boundary, recursion        | **YES**       |
| **HIGH**     | Breaks under realistic conditions or leaves a risk unproven: swallowed failures, untested criteria, config in code   | **YES**       |
| **MEDIUM**   | Raises maintenance cost or leaves a minor risk: missing negative test, reinvented capability, business value in code | No            |
| **LOW**      | Style inconsistency, naming deviation, test bloat, improvement opportunity                                           | No            |

| Finding (traced)                                                                                  | Severity |
| ------------------------------------------------------------------------------------------------- | -------- |
| SOQL, DML, callout or async enqueue reachable once per record in a bulk path                      | CRITICAL |
| Missing sharing, CRUD or FLS enforcement where user input or user-visible data crosses the class  | CRITICAL |
| Dynamic SOQL built from unbound, unallowlisted input; `innerHTML` with untrusted data             | CRITICAL |
| Credential or token in source                                                                     | CRITICAL |
| Automation re-entry that the traced order of execution makes recursive                            | CRITICAL |
| A blocker under the [Tests rules](../sf-implement/sf-rules.md#tests)                              | HIGH     |
| An acceptance criterion or introduced risk with no test that proves it                            | HIGH     |
| Callout path without `Test.setMock`; `SeeAllData=true` without a stated platform reason           | HIGH     |
| Swallowed partial failure: an unhandled `SaveResult`, publish result or async failure             | HIGH     |
| `without sharing` with no stated reason                                                           | HIGH     |
| Record or org ID, endpoint, or email address in code where configuration owns it                  | HIGH     |
| Flow DML or action element without a fault connector                                              | HIGH     |
| Non-selective query on a large object; nested scans that pressure CPU                             | HIGH     |
| Two automations writing the same field on the same event                                          | HIGH     |
| Reinventing a platform or repository capability the checklist's Easy section lists                | MEDIUM   |
| Business value in code (threshold, picklist value, feature switch) the issue suggests will change | MEDIUM   |
| Negative or permission test missing where failure handling or access rules changed                | MEDIUM   |
| Trigger and record-triggered Flow on the same object and event, without a conflict                | MEDIUM   |
| Test bloat; style or naming deviation from repository conventions                                 | LOW      |

A class with no sharing keyword that is not an entry point inherits its caller's and is not a finding. A missing recursion guard is a finding only when re-entry is traced. When the business intent behind a hard-coded value is unclear, ask rather than grade it.

## Phase 4: Order of execution

For each object with changed automation, inventory what runs on the changed events and report it in the template's **Execution order** section:

```text
OBJECT: Account (update)
  1. Before-save flows:  [list]
  2. Before triggers:    AccountTrigger → AccountTriggerHandler.beforeUpdate()
  3. Validation rules:   Account_Active_Owner, Account_Required_Industry
  4. After triggers:     AccountTrigger → AccountTriggerHandler.afterUpdate()
  5. After-save flows:   Account_Sync_Contacts (NEW)
```

Count triggers per object from each trigger's `on <Object>` clause; file names don't reliably say. Grade what the inventory shows with the table: same-field writes, traced re-entry, and cross-object cascades that return to the first object.

## Phase 5: Tests and coverage

Grade test findings with the table against the Tests section of the checklist and of sf-rules. With a confirmed org, run the changed classes' tests once with coverage and check each changed class against the repository's bar:

```bash
sf apex run test --target-org <alias> --class-names "TestClass1,TestClass2" \
  --code-coverage --result-format human --wait 10
```

When LWC behavior changed, its Jest tests cover the changed interactions, a wire mock stands in for Apex, and error states are tested where error handling changed.

## Phase 6: Deploy readiness

Check the change deploys in the order in [sf-rules.md](../sf-implement/sf-rules.md#deploy-order); write the corrected sequence for any violation. Fill in the template's checklist, listing every item you could not confirm under **Not verified**:

- [ ] Changed files compile
- [ ] Local tests pass and each changed class meets the coverage bar
- [ ] No CRITICAL or HIGH findings
- [ ] Deploy order resolves every dependency
- [ ] Permission sets grant every new object and field
- [ ] Page layouts show new user-facing fields
- [ ] Rollback plan documented
