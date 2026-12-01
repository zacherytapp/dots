# Salesforce gotchas

Interrogate the change against the Salesforce [checklist](../sf-review-code/checklist.md) and [sf-rules.md](../sf-implement/sf-rules.md), and write into the ticket only the risks that apply, each specific: the limit at risk and where ("recalculation queries child Opportunities per record, against the 100-query limit"), not "watch limits". Confirm any limit you're unsure of through [sf-docs](../sf-docs/SKILL.md).

The ticket must also pin these, which implementers routinely miss:

- **FLS for new fields** on a named permission set in the [inventory](inventory.md): a field the tests see but the running user can't is a classic post-deploy bug.
- **Validation rules and required fields** the change's DML must satisfy, by API name.
- **LWC behavior** gets its own Jest tests, including the rejected state of a wire or promise; it never rides on Apex coverage.
