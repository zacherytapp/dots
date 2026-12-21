# One command per Claude subscription. Each machine keeps one account in ~/.claude
# and the other in ~/.claude-<account>, whose settings, hooks, rules and skills link
# back to ~/.claude. Plain `claude` uses ~/.claude.

function _claude_account {
  local dir="$HOME/.claude-$1"
  shift
  if [[ -d $dir ]]; then
    CLAUDE_CONFIG_DIR=$dir command claude "$@"
  else
    env -u CLAUDE_CONFIG_DIR claude "$@"
  fi
}

function claude-beloit { _claude_account beloit "$@" }
function claude-gmail { _claude_account gmail "$@" }
