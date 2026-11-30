[ -r "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"

export EDITOR=nvim
export VISUAL=nvim
export SUDO_EDITOR=nvim
export MANPAGER='nvim +Man!'

# Tailscale SSH skips pam_systemd, so remote commands (e.g. waypipe server) lack the runtime dir.
[[ -z $XDG_RUNTIME_DIR && -d /run/user/$UID ]] && export XDG_RUNTIME_DIR=/run/user/$UID

# Unmatched globs stay literal (grep --include=*.go) instead of failing with "no matches found".
setopt no_nomatch

# PATH for every zsh, interactive or not; ~/.profile mirrors it for sh, bash and uwsm.
export PNPM_HOME="$HOME/.local/share/pnpm"
typeset -U path
path=(
  "$HOME/.juliaup/bin"
  "$HOME/.local/bin"
  "$HOME/bin"
  "$PNPM_HOME/bin"
  "$HOME/go/bin"
  /opt/pmd/bin
  $path
)
export PATH
