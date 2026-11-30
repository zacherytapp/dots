# Salesforce Specs and Tickets

Salesforce work items use Matt Pocock's templates and every rule they carry: the `<spec-template>` in `~/.agents/skills/to-spec/SKILL.md` and the ticket templates in `~/.agents/skills/to-tickets/SKILL.md`. Add the Salesforce detail below; don't invent another structure.

## Specs

A Salesforce spec follows the spec template and, like any spec, names no file paths. Its **Implementation Decisions** settle the data model, the automation choice (Apex or Flow, synchronous or asynchronous), the security model (sharing, CRUD/FLS, permission sets), and the org setup convention. The exact artifacts belong in tickets.

## Tickets

A Salesforce ticket follows the ticket template: its **What to build**, **Acceptance criteria** and **Blocked by** stay as written. Unlike other tickets it names exact metadata, because API names and metadata paths are the contract an implementer works against. Add these sections after **What to build**:

```md
## Implementation

<The approach, plus the deploy order for the phases in play: objects and fields → permission sets → Apex → draft Flows → activation>

## Project references

<The Touch / Create map from inventory.md: classes, methods, field API names, LWC, Flows, permission sets>

## Org & setup

<The block from org-setup.md: org, standup commands, permission sets, seed data, validation>

## Salesforce constraints

<Only the risks from gotchas.md that apply, each specific: the limit at risk and where>

## Tests

<Test classes and methods to extend or create, with bulk, permission, and mock cases only where the change introduces that risk>

## Verification

<Focused `sf apex run test --tests <Class.method>` and Jest commands only; sf-implement runs the single `RunLocalTests` dry-run at its integration gate>
```

## Updating the source

Propose exact replacement text by default, and edit only when the user asked for updates or authorized them, as [review-issue](../review-issue/SKILL.md#workflow) requires. When authorized:

- **Local tickets:** edit the spec or ticket file under `.scratch/<feature-slug>/`.
- **GitHub:** `gh issue view <n> --comments`, then `gh issue edit <n> --body-file <file>`.
- **Forgejo/Gitea:** `gt issue view <n> --comments`, then `gt issue edit <n> --body-file <file>`.

Preserve the title, labels, and still-true original content. Fold each comment's durable content (decisions, constraints, links, corrections) into the relevant section rather than dumping it, then add a trailer:

```md
---

_Consolidated from N prior comments during review._
```

Don't delete comment history; add one brief comment noting the body now supersedes the thread. Deleting someone else's comment is a stop-and-ask.

## The self-contained test

Before finishing: could an implementer complete the ticket having opened only the links inside it, with no repo hunting, comment thread, or org guessing? If not, it isn't ready.
