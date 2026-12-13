# Claude Code with the homelab gateway key (plan AP-11 in the homelab repo).
#
# The homelab-core plugin's .mcp.json reads ${HOMELAB_MCP_TOKEN} from the
# session's environment, so `claude` has to start with it. `with-secrets
# homelab` puts it (and, on naamah, RECORDINGS_S3_KEY_ID / RECORDINGS_S3_SECRET_KEY)
# into claude's environment only, never the shell's. Opt-in per machine: without
# a homelab secrets file this is plain `claude`, so a machine that isn't part of
# the homelab, or has no 1Password service account yet, starts as before.
#
#   ~/.config/credstore/homelab.env     KEY=value, mode 600
#   ~/.config/with-secrets/homelab.env  KEY=op://vault/item/field (see with-secrets)
function claude {
  local cfg=${XDG_CONFIG_HOME:-$HOME/.config}
  if [[ -e $cfg/credstore/homelab.env || -e $cfg/with-secrets/homelab.env ]]; then
    ~/.local/bin/with-secrets homelab -- claude "$@"
  else
    command claude "$@"
  fi
}
