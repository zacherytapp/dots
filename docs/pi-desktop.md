# Pi editing and desktop notifications

Start a new Pi TUI. Don't `/reload` while background jobs or teammates are active. Existing sessions keep their loaded extensions. `pi-vim-editor@0.12.0` starts in Insert; Esc enters Normal, `i` returns to Insert, `o` adds a line, and Enter submits. Esc first dismisses autocomplete or cancels a pending motion; Esc in Normal otherwise reaches Pi. Left in an empty prompt still opens `/sessions`.

## Viewing incubus in Herdr over Tailscale SSH

Herdr Core runs the shell on the host, even when its app runs elsewhere. Pi cannot infer the viewing desktop from the shell's display or SSH variables. Herdr handles its own app status and toasts. For **system notifications and Noctalia** run one bridge on the viewing desktop, not in an SSH shell. It needs Node, OpenSSH and `notify-send`; the Noctalia widget also needs the enabled `lowcache/claude-companion` plugin and `noctalia` CLI. No npm install is needed on the viewer.

```sh
host=zakk@incubus  # or the SSH alias you use for this machine
dir="$HOME/.local/share/pi-desktop"
mkdir -p "$dir"
scp "$host:.pi/agent/extensions/pi-sessions/bridge.mjs" "$host:.pi/agent/extensions/pi-sessions/desktop.mjs" "$dir/"
node "$dir/bridge.mjs" "$host"
```

Keep the last command running. If the same dotfiles are already deployed on the desktop, just run `node ~/.pi/agent/extensions/pi-sessions/bridge.mjs zakk@incubus`. On disconnect, run it again. Ctrl+C stops it. The bridge follows **all bridge-routed sessions for that SSH account**, not just a single Herdr tab. Run it only on the desktop that should receive them. No inbound port, forwarded D-Bus, or SSH config changes. The server uses Node 24+ and the existing `~/.pi/agent/session-status` registry. Old live Herdr sessions can report working/waiting/idle without a reload, but cannot distinguish aborts from completion or report failures until restarted.

## Other routes

- Local graphical shell: `notify-send` and Noctalia directly. For **local Herdr Core**, use `PI_DESKTOP=local pi` because the same Core can serve remote viewers.
- Plain SSH: OSC 777 travels back to the viewing terminal, not the host desktop bus. Allow notifications in a compatible terminal such as Ghostty. tmux needs `set -g allow-passthrough on` (already configured here). The extension checks attached tmux clients periodically; the switch can take three seconds. Terminal focus rules may suppress banners. Hidden/detached panes, nested multiplexers and unsupported terminals may drop OSC. No persistent Noctalia state over OSC.
- To bypass terminal limitations, use `PI_DESKTOP=bridge pi` with the viewer command above. `PI_DESKTOP=terminal pi` forces OSC instead. These overrides apply at launch. Desktop services are optional; missed notifications are not replayed.
- Direct Herdr Core uses Pi's native OSC 7501. In tmux the active pane reports via passthrough on transitions; the outer terminal can show only one pane's status. Classic Herdr uses the managed `herdr integration install pi` extension, separate from Claude's hooks.

## Signals and checks

The bridge sends an ephemeral process/start identifier, sanitized project basename, status, worker count, outcome and failed task ID. It does not send prompts, session names, transcript paths, commands, logs or error text. Noctalia uses `Pi` or `Pi+N` in the model field, not token telemetry. Idle or stopped roots retire independently. A dialog or a final question requests attention. Background failures identify the task by ID; look it up with `/tasks`. Completion is based on settled turns, not tool calls. The receiver requests critical priority for failures and input; terminal banners follow the terminal's policy.

To check the viewing desktop, start a fresh Pi, ask it to do a short task and switch away. Expect activity, then a single Pi completion banner and no working indicator. Check desktop notification permissions and Do Not Disturb if it is missing. Herdr in-app toasts are independent. The host-side tests use isolated terminals, a local OpenSSH connection, and the host's Noctalia; they cannot confirm a banner on another physical desktop.
