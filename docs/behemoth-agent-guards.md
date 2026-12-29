# Behemoth agent guard trial

Claude and Pi use their stowed settings and source files. On Behemoth, run
`node .local/bin/config/src/install-agent-guards.ts` for a preview and add
`--apply` to merge the Codex and Antigravity hook groups and link the OpenCode
v2 server plugin. This is a separate trial step outside the machine installer.
Keep the checkout in place. The three integrations load code from it.

Restart the agents, review the new Codex commands in `/hooks` and run
`/reload` in Pi. Codex uses a Zenity checkbox for hook approvals. Cancellation,
no display or a 90-second timeout blocks the call. Antigravity uses
`force_ask`, Pi uses its confirmation dialog and OpenCode escalates matching
permission requests. No adapter grants an underlying sandbox permission.

## Review findings

- Blanket disk rules caught image reads, test fixtures and partition listing.
  Ask about `fdisk`, and about `dd` when its output can't be read from the
  command. Keep formatting, direct device output and
  interactive partitioning denied. The device rule also covers `/dev/null`.
- Search patterns mentioning a protected filename and credential templates
  can match the same expressions as real files. The Bash evaluator now
  distinguishes simple literal patterns from file operands and recognizes
  example, sample and template suffixes on selected registry, AWS and Git files.
- Claude's `Read(~/.ssh/id_*)` also matches public keys. Retain the blanket
  denial so arbitrary private key names stay covered. The shell evaluator
  distinguishes public keys and SSH identity arguments. Home registry,
  Docker and Kubernetes settings can contain live credentials, so keep them
  denied even when some machines use external credential helpers.
- Claude's existing auto mode converts hook decisions to warnings. Native
  permission rules remain important. The other adapters enforce the shared
  tool gate independently of that mode. Claude's desktop status, consent UI,
  session diagnostics and Apex/Stop lifecycle checks remain Claude-specific.
- The adapters share Pi's resource and command heuristics, including its
  extra protections for file edits. Their coverage depends on host events.
  OpenCode checks permission resources and scans plain text tool output.
  Codex withholds high-severity results that Claude would redact. Antigravity
  scans the latest user text before model calls. Scripts, computed paths,
  raw logs and tools outside these events are outside the guarantee.

## Verification and removal

Run `node --test .local/bin/config/src/agent-guard.test.ts .claude/hooks/bash-guard.test.ts`
to simulate decisions without running the proposed disk or credential commands.
For an interactive check, request `git status`, then `fdisk --list` and cancel
the second operation. Verify that the first operation receives no guard prompt.

To remove the local adapters, remove only the entries invoking
`agent-guard.ts` from `~/.codex/hooks.json`, remove the `behemoth-guard` group
from `~/.gemini/config/hooks.json` and unlink
`~/.config/opencode/plugins/behemoth-guard.ts`. Restart the affected agents.
