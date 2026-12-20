# Whimsical

Run `/reload` in Pi to activate. Each interactive turn gets a random working message. Every message appears once before the pool refills, and the last message won't immediately repeat. Pi's default returns at turn end.

Edit `messages.ts` to change the pool. Omit the trailing `...`; the extension adds it. No network access or Claude installation is required.

The list combines all 624 entries from [dmmulroy’s whimsical.ts](https://github.com/dmmulroy/.dotfiles/blob/main/home/.pi/agent/extensions/whimsical.ts), Claude Code spinner verbs, and original additions. The Claude Code section includes the union of the published npm lists in [1.0.120](https://www.npmjs.com/package/@anthropic-ai/claude-code/v/1.0.120), [2.0.76](https://www.npmjs.com/package/@anthropic-ai/claude-code/v/2.0.76), and [2.1.80](https://www.npmjs.com/package/@anthropic-ai/claude-code/v/2.1.80), plus five additional words or spellings found in the installed 2.1.346 release. Shared entries appear only once.

## Claude Code spinner verbs

Claude Code rotates verbs while a turn runs. [Version 2.1.23](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md#2123) introduced `spinnerVerbs`. Its `verbs` array can extend the built-ins (`mode: "append"`) or replace them (`mode: "replace"`). An empty replacement keeps the built-ins. [Settings reference](https://code.claude.com/docs/en/settings-reference#spinnerverbs)

Custom verbs do not apply to the past-tense duration message after a turn. [Version 2.1.144](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md#21144) restored that distinction. [Version 2.1.333](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md#21333) moved the shipped words into a built-in mod; custom verbs still appear when it is disabled.

## Seasonal verbs

I found no seasonal word list, activation dates, or selection rules in [Anthropic’s Claude Code docs](https://code.claude.com/docs/llms-full.txt) or [changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md). The [settings reference](https://code.claude.com/docs/en/settings-reference#spinnerverbs) gives examples, not a complete inventory.
