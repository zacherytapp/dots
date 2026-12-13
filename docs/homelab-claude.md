# Homelab Claude Code config

The homelab plugin marketplace (`homelab`, `https://forgejo.abyssus.me/zakk/claude-marketplace.git`) is declared in the tracked `.claude/settings.json` (`extraKnownMarketplaces` with `autoUpdate`, and `homelab-core@homelab` in `enabledPlugins`), so every machine that stows this repo gets the plugin at its next Claude Code session. The plugin's `homelab` MCP server (`https://mcp.abyssus.me/mcp`) sends `Authorization: Bearer ${HOMELAB_MCP_TOKEN}`.

## Token

`.config/zsh/claude.zsh` wraps `claude` in `with-secrets homelab --` when the machine has a `homelab` secrets file, so the key is in `claude`'s environment only. Create one per machine (neither file is tracked):

```sh
# ~/.config/with-secrets/homelab.env (1Password refs, resolved by `op run`)
HOMELAB_MCP_TOKEN=op://<vault>/<item for this machine>/credential
# naamah only, for the homelab-mac plugin's recording uploads
RECORDINGS_S3_KEY_ID=op://<vault>/<recordings key item>/key id
RECORDINGS_S3_SECRET_KEY=op://<vault>/<recordings key item>/secret key
```

Or, without 1Password, `~/.config/credstore/homelab.env` with `KEY=value` lines and mode 600. The key for each machine is a client in the homelab repo's `k8s/apps/ai-gateway/values.yaml` (`incubus`, `naamah`); the plaintext sits in the homelab Ansible vault as `vault_homelab_mcp_token_<machine>` until stored. The recordings S3 key is `recordingsKey` in `k8s/platform/garage/values-secrets.yaml`.

## Per machine

- **incubus:** `homelab-core` only, from the tracked settings. Balberith's managed settings (Ansible) cover the jumpbox.
- **naamah:** `homelab-core` from the tracked settings; `homelab-mac@homelab` is not in the shared file (it would install on every machine). Enable it on naamah only, once the plugin exists, with `claude plugin install homelab-mac@homelab --scope user`, then keep that line out of the repo (`git update-index --skip-worktree .claude/settings.json`, or `git checkout .claude/settings.json` after).

## What homelab-core will duplicate

Once the plugin is live, remove these from this repo so nothing is installed twice: the generic skills (`babysit-pr`, `deslop`, `file-pr`, `find-skills`, `implement-pr-fixes`, `merge-pr-into-main`, `pr-host`, `project-cleanup`, `review-and-commit`, `review-code`, `review-issue`, `test-prune`, `triage-decisions`, `write-a-skill`, `clean-disk`; the `sf-*` Salesforce ones stay unless the plugin takes them), the guard hooks in `.claude/hooks/` (`secret-guard`, `sensitive-data-guard`, `prompt-injection-guard`, `bash-guard`, `git-guard`, `organize-guard`) with their entries in `.claude/settings.json`, and `.claude/rules/` (`context7.md`, `file-organization.md`, `worktrees.md`).
