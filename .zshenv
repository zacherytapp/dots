[ -r "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"

# Stop runaway agent redirects at 512 MiB per file. zsh counts 512-byte blocks.
if [[ -n ${CLAUDECODE:-}${CODEX_THREAD_ID:-}${PI_SESSION_ID:-} ]]; then
  () {
    local current=$(ulimit -Sf)
    if [[ $current == unlimited ]] || (( current > 1048576 )); then
      ulimit -Sf 1048576
    fi
  }
fi

# Agents' Vitest, Jest and Playwright runs take turns, however they are started.
if [[ -n ${CLAUDECODE:-}${CODEX_THREAD_ID:-}${PI_SESSION_ID:-}${T3CODE_THREAD_ID:-} && -r $HOME/.config/agents/node-heavy-slot.cjs && ${NODE_OPTIONS:-} != *node-heavy-slot* ]]; then
  export NODE_OPTIONS="--require=$HOME/.config/agents/node-heavy-slot.cjs${NODE_OPTIONS:+ $NODE_OPTIONS}"
fi

export EDITOR=nvim
export VISUAL=nvim
export SUDO_EDITOR=nvim
export MANPAGER='nvim +Man!'

# pi copies via wl-copy when WAYLAND_DISPLAY is set, so on a remote herdr machine its
# selection lands on the remote clipboard. Also emitting OSC 52 lets herdr forward it
# to the attached client's terminal (and is harmless locally).
export PI_CLIPBOARD_OSC52=1

# Tailscale SSH skips pam_systemd, so remote commands (e.g. waypipe server) lack the runtime dir.
[[ -z $XDG_RUNTIME_DIR && -d /run/user/$UID ]] && export XDG_RUNTIME_DIR=/run/user/$UID

# Unmatched globs stay literal (grep --include=*.go) instead of failing with "no matches found".
setopt no_nomatch

# PATH for every zsh, interactive or not; ~/.profile mirrors it for sh, bash and uwsm.
export PNPM_HOME="$HOME/.local/share/pnpm"
typeset -U path
path=(
  "$HOME/.config/agents/bin"
  "$HOME/.juliaup/bin"
  "$HOME/.local/bin"
  "$HOME/bin"
  "$PNPM_HOME/bin"
  "$HOME/go/bin"
  /opt/pmd/bin
  $path
)
export PATH

# Untracked machine-specific environment for every zsh (e.g. PNPM_HOME on macOS).
[[ -r "$HOME/.config/zsh/env.local.zsh" ]] && source "$HOME/.config/zsh/env.local.zsh"

# Agent and SSH commands skip .zshrc. Load the nvm default once if the parent
# shell didn't already select a version for Node-based tools such as Pi and Codex.
if [[ ! -o interactive && -z ${NVM_BIN:-} && -s "$HOME/.config/nvm/nvm.sh" ]]; then
  export NVM_DIR="$HOME/.config/nvm"
  source "$NVM_DIR/nvm.sh"
fi
export SF_USE_GENERIC_UNIX_KEYCHAIN=true
