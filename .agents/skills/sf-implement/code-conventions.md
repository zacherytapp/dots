# Salesforce code conventions

The repository's `AGENTS.md`, contribution guide, ADRs, Code Analyzer config, formatter and neighbouring source win. Infer from them the headers, ApexDoc tags, sharing, error, trigger-framework, assertion and test-data conventions before writing.

- Add ApexDoc only where repository rules or a non-obvious public contract need it. Never add a personal author name, or claim a PMD rule is enabled without reading the active config. Keep required copyright or generated headers.
- Comments state a non-obvious reason or platform constraint. Add metadata comments only when the repository keeps them and retrieve/deploy round-trips preserve them.
- An untyped `Object` or `Map<String, Object>` crossing a boundary is a smell when a DTO or platform type fits.
- Design bulk behavior from the real entry point and transaction. Add dependency injection, wrappers, recursion tracking or async work only when a concrete boundary needs it; guard recursion as [sf-rules.md](sf-rules.md#recursion) describes.
- Branches follow the repository's convention, else `<intent>/<ticket>-<outcome>` in kebab case, e.g. `fix/1234-handle-expired-token`.
