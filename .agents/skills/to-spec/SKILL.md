---
name: to-spec
description: Turns the current conversation into a versioned spec, by synthesis rather than interview.
disable-model-invocation: true
---

Synthesize what the conversation and codebase already establish into a spec. Don't interview the user: unresolved points go under Open Questions.

## Process

1. Explore the repo if you haven't already, using subagents for broad sweeps. Use the project's own vocabulary and respect its ADRs and agent instructions. Read commands, versions and conventions from the repo; don't guess them.
2. Pick the target. Use the project's issue tracker when it designates one; otherwise write `docs/specs/<feature>.md`. If a spec for this feature exists, write the next version (V[N+1]) and carry forward any deferred items still deferred. Never overwrite a spec without asking.
3. Fill the template below. Drop a section only when it truly doesn't apply, and keep it to decisions, not file-by-file detail. Testing Strategy names the highest existing seam to test the feature through; propose a new seam only when none fits.
4. Report where the spec lives and list its Open Questions.
5. Offer to write the plan and tasks. On a yes, read [to-tasks](../to-tasks/SKILL.md) and hand it to a subagent with the spec's location and the target from step 2. Run it in the foreground unless the user wants to keep talking, and relay its plan location and task count.

## Template

```markdown
# Spec: [Project/Feature Name] — V[N]

## Objective

[What we're building and why. User stories or acceptance criteria.]

## Tech Stack

[Framework, language, key dependencies with versions]

## Commands

[Build, test, lint, dev — full commands]

## Project Structure

[Directory layout with descriptions]

## Code Style

[Example snippet + key conventions]

## Testing Strategy

[Framework, test locations, coverage requirements, test levels]

## Boundaries

- Always: [...]
- Ask first: [...]
- Never: [...]

## Success Criteria

[How we'll know this is done — specific, testable conditions]

## Out of Scope (Deferred)

[Ideas explicitly excluded from this version — the V2 backlog. One line each: what, and why it's deferred.]

## Open Questions

[Anything unresolved that needs human input]
```
