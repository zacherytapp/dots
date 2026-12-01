# Salesforce implementation boundaries

Develop, dry-run and deploy only in a confirmed scratch org or sandbox, from a feature branch in a worktree under `.worktrees/`. Never deploy to production, package metadata, edit package configuration, promote a package version, or develop against a Dev Hub; a ticket that mentions production or packaging does not authorize it.

## Stop and ask

- The target org or release path is ambiguous.
- Any path leads to production or the Dev Hub.
- A scratch org is needed but no approved Dev Hub is available.
- Org changes would be overwritten by retrieve/reconcile.
- Referenced metadata is absent or local and org state disagree irreconcilably.
- The ticket asks for production deployment, packaging, or package creation.
- Parallel tickets need more scratch orgs than the user approved.

## Never

Break a rule in [sf-rules.md](sf-rules.md) or skip a step of the skill, commit the `.worktrees/` directory itself, or write a throwaway script when the `sf` CLI or the repository's tools suffice.
