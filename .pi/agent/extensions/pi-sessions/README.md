# pi-sessions

Open the full-terminal dashboard with **←** in an empty editor or `/sessions`. Use ↑/↓ or Page Up/Down to move, Enter to open, `n` for a blank session, `/` to search saved messages, and Esc to close.

Inside Herdr Core, `n` and opening a stopped session start an independent Pi terminal and attach to it, even when tmux is also present. Enter on a live Pi attaches by process ID. Press Ctrl+\\ to detach and return without stopping Pi. `/handoff` starts an independent terminal without attaching.

If Herdr Core isn't available, the following fallbacks apply. Inside tmux, `n` and opening a stopped session focus a new window so the current session can keep working. Outside tmux they use Pi's native session replacement in the current terminal. Enter on a live session focuses its pane on the same tmux server. From outside tmux, it attaches to a verified pane on the default server instead (use your tmux prefix, then `d`, to return). This avoids opening a duplicate transcript. `/handoff [focus]` is separate: it starts background work from a generated brief.

## Automatic names

An unnamed interactive session gets a short title in the background when you submit a text request. `/name` and handoff titles take precedence. Old transcripts aren't bulk processed. Resuming an unnamed session and submitting a request makes it eligible. If the task is unclear or generation fails, the extension can try once more on a later request.

This is an extra model request, recorded as `session-title` usage. It sends up to 1,200 characters each from the opening and current requests, after basic redaction. It does not send the transcript, tool results or images. Redaction is best-effort. The provider stays the same as the active model: OpenAI OAuth uses `gpt-5.6-luna`, OpenAI API keys use `gpt-5.4-nano`, and OpenCode Go uses `claude-haiku-5-5`. Other providers have no default. Set `PI_SESSION_TITLE_MODEL` to an available model ID on the active provider, or `off` to disable. If unavailable, the existing first-message fallback remains.

## Find messages

- `/find [query]` searches every branch of this session in memory. If no literal matches exist it tries fuzzy matching on the beginning of messages.
- `/find-all [query]` searches saved sessions under the Pi agent directory and shows up to 250 newest matches. The first search builds a local index in a worker. Subsequent searches index changes. `cache/session-finder/index.sqlite` stores metadata and a contentless trigram index; previews come from the JSONL files. Treat the cache as private. It can be removed with Pi closed.

All terms must match. Uppercase makes a query case-sensitive; quote phrases. Examples:

```
/find u: "date picker"
/find a: migration
/find-all cwd:dotfiles tc:edit settings
/find-all tr:bash "test failed"
```

Use `u:`/`user:`, `a:`/`assistant:`/`llm:`, `t:`/`tool:`, `tc:`/`call:` or `tr:`/`result:`. Tool filters accept an optional name. `cwd:` applies to all-session search. Thinking blocks aren't indexed.

Move with arrows, Ctrl-P/N, Ctrl-K/J or Page Up/Down. Ctrl-U/D scroll the preview, Tab/Shift-Tab cycle roles, Ctrl-S toggles scope, and Esc/Ctrl-C closes. Enter asks before changing sessions or branches. In Pi fullscreen mode it attempts to scroll to the match using Pi's internal layout. In regular mode, or for messages no longer rendered, read the preview instead. Focusing another live terminal doesn't reposition its transcript.

## Tests

Use Node 26: `node --test test/*.test.ts`. Set `PI_SESSIONS_SMOKE=1` to include isolated terminal tests (requires `pi` and `tmux`). From a Herdr Core terminal, set `PI_SESSIONS_CORE_SMOKE=1` to also test launching, detaching and reattaching with `hc` inside tmux.
