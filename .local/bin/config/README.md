# Installer and setup

Arch and CachyOS get full machine setup. Ubuntu, Debian and Fedora get
[applications only](#standalone-applications). This directory is never stowed.

## Fresh machine

Only Arch and CachyOS stow the checkout.

```sh
git clone git@github.com:zacherytapp/dots.git ~/Projects/dots
cd ~/Projects/dots/.local/bin/config
sudo ./install.sh              # every default step for this distro
./install.sh --list            # the steps, in order
sudo ./install.sh node claude  # only these steps
sudo ./install.sh gaming kvm   # Arch and CachyOS only
./install.sh verify            # check the result, as your normal user
```

Review the entire checkout, including local edits and untracked files, before using sudo.
The bootstrap and TypeScript sources run as root. Use a trusted clone with no concurrent
writers and ordinary sudo with a clean environment. Never grant passwordless sudo for this
script. The bootstrap verifies Node.js 24 against signed checksums using the Node release
keyring fetched from GitHub. Root publishes the executable in `/var/cache/dots-setup/`.
Unprivileged runs can reuse it or fall back to a separate `~/.cache/dots-setup/` download.

- **Arch and CachyOS settings** come from the environment or a prompt: `USER_NAME`, `USER_EMAIL`,
  `SETUP_HOSTNAME` (keep the current name when blank) or `SETUP_PROFILE=behemoth`.
  `NONINTERACTIVE=1` never prompts and `SKIP_UPGRADE=1` skips the system upgrade.
- **Re-running is safe.** Steps only install what's missing.
- **Failures don't stop the run.** The summary lists them and the command to re-run only those.
  The log is `/var/log/dots-setup.log`.
- **In a container**, services, the firewall, the hostname and flatpaks are skipped.

Arch and CachyOS include the following steps.

- **Dotfiles.** Files a fresh install leaves in the way (`~/.bashrc`, ...) are moved to
  `~/.dots-backup/<timestamp>/` before linking.
- **Shell.** zsh as the login shell. Outside CachyOS it also gets oh-my-zsh, powerlevel10k and
  the autosuggestion and highlighting plugins. TPM for tmux.
- **Toolchains.** rustup, nvm with Node LTS, and pnpm with the Salesforce CLI, LWC language
  server, tree-sitter and formatters.
- **Neovim.** Restore plugins including lazy.nvim at the `lazy-lock.json` commits, then wait
  for the configured Mason tools and Tree-sitter parsers. The `nvim` step checks executables,
  parser loading and language server availability. Rerun it to repair interrupted downloads.
  The Salesforce servers come from the toolchain and Salesforce steps.
- **Salesforce.** JDK 17+, PMD 7 in `/opt/pmd`, the Apex, Visualforce and Aura language servers,
  and `sf code-analyzer`.
- **AI agents.** Claude Code, herdr, Plannotator, pi, OpenCode v2 and Codex, with Matt Pocock's and Plannotator's skills.
- **Dictation.** Hex push-to-talk (`hex-bin`) starts with the graphical session. Finish the local model download in Hex before dictating. In a graphical session, `install.sh verify` checks the packaged service, model readiness and whether any dictation mode has post-processing or transformations enabled.
- **Security.** ufw, fail2ban, sshd hardening on Arch, and checks for existing personal keys.

| Path           | What it is                                                                               |
| -------------- | ---------------------------------------------------------------------------------------- |
| `src/distros/` | machine plans in `arch.ts` and CLI defaults in `applications.ts` with per-distro options |
| `src/steps/`   | steps every distro shares                                                                |
| `src/desktop/` | Hyprland + Noctalia install and its pre-checks                                           |
| `src/verify/`  | what `install.sh verify` checks                                                          |
| `test/`        | Docker tests                                                                             |
| `cachy/`       | jail.local, the pacman hook and reviewed host snapshots                                  |

## Personal keys on Arch and CachyOS

The installer never generates personal keys. If missing, import your existing keys or run
`gpg --full-generate-key` (choose an expiry) and `ssh-keygen -t ed25519` as your normal user.
Use strong passphrases and keep secure backups. Never overwrite an existing identity.
Run `sudo ./install.sh keys` with the matching email to initialize a new password store.
Review older keys separately before rotating them. Keep access to encrypted data and test
replacement SSH access before retiring any key.

## Reconciling SSH on Arch and CachyOS

Use a local or out-of-band console. Keep the current session open and confirm a second
non-root SSH login with working sudo. Back up SSH, UFW and fail2ban configuration outside
the checkout. Record `sudo ufw status numbered`, `sudo ufw show added` and actual listeners
with `sudo ss -lntp`. Check `sudo sshd -t` and `sudo sshd -T`, including relevant Match
contexts with `-C`. Stop for custom ports, socket activation or root-only access and adapt
the policy manually first. The installer assumes TCP 22 and disables root login.

1. Run `sudo ./install.sh firewall`. The default limits SSH and denies other inbound
   connections. Existing rules remain. Review web, LAN and IPv6 exceptions individually.
   For required services add narrow source, protocol and port rules first. Remove only
   confirmed obsolete rules with `sudo ufw delete NUMBER`, listing again after each change.
   Never reset the firewall. Test a fresh login before continuing.
2. Run `sudo ./install.sh fail2ban`, then check `sudo fail2ban-client status sshd`.
   Review conflicts with existing jail settings manually.
3. Run `sudo ./install.sh sshd` after reviewing drift. This step requires the default UFW
   policy and a running jail. For intentional exceptions, manually merge the SSH drop-in,
   test with `sudo sshd -t` and reload the active daemon with `sudo systemctl reload sshd`.
   The separate `network` step changes MAC addresses and is unnecessary here.
4. Run `sudo -v` then `./install.sh verify` as your user. Privileged probes use noninteractive
   sudo. Extra firewall rules, including intentional exceptions, register as drift. Confirm
   a new SSH session and sudo before closing the original.

If access fails, use the console to restore the previous SSH rule first, unban your client
with `sudo fail2ban-client set sshd unbanip ADDRESS` if needed, and restore the previous
drop-in (move a newly created one outside the include directory). Validate with
`sudo sshd -t` before reloading sshd. Retest access from a separate connection.

## Desktop on Arch and CachyOS

- **Install.** The default `desktop` step checks for Hyprland 0.55+ for the Lua config.
  It warns about leftover bars, display managers and NVIDIA GPUs.
- **Login screen.** `sudo ./install.sh greeter` (opt-in) replaces gdm/sddm with
  noctalia-greeter on greetd.
- **Theme.** `.config/noctalia/palettes/GruvboxMaterial.json` drives Noctalia, whose templates
  render GTK, Qt, KDE, kitty, ghostty, alacritty and btop colors. The rendered files are
  committed, so apps are themed before Noctalia first runs. Hyprland (`colors.lua`), Neovim, tmux,
  herdr, fzf, bat/delta and the GNOME theme use the same hex values.
- **Settings drift.** The Noctalia settings window saves to `~/.local/state/noctalia/settings.toml`,
  which isn't stowed. Run `noctalia-sync` to diff it against the repo and copy what you want into
  `config.toml`. Keep wallpaper and monitor choices local. Only use `noctalia-sync --clear` when you want to archive all overrides.

## AI agents on Arch and CachyOS

The `claude`, `herdr` and `agents` steps add the tools themselves. The `agents` step then fails if
any linked skill, rule, hook or settings file isn't the repo's copy, and runs `hook-doctor` to
check every hook can run. `install.sh verify` repeats both checks.

Dots carries the selected Matt Pocock skills in `.agents/skills` with matching Claude links.
The stow step runs `src/link-skills.ts` to link whole directories into `~/.agents/skills` because Codex skips symlinked `SKILL.md` files. It backs up previous Stow trees and stale Claude links into managed skill directories under `~/.dots-backup`. Conflicts with independent installs stop the preflight before either tree changes. Leave the full Matt Pocock plugins disabled
to avoid duplicate commands. Plannotator uses its Claude, OpenCode and pi integrations and
`npx skills add -g` for shared skills. The installer skips names already present.

Pi loads the stowed files in `.pi/agent/extensions/`. The agents step installs dependencies from
the repo root. For a manual setup run `pnpm install --frozen-lockfile` there before starting Pi.
Use `/reload` after changes. Run `pnpm test:pi` with managed Pi installed, or
`PI_SESSIONS_SMOKE=1 pnpm test:pi` to include isolated tmux sessions.

Some things are untracked on purpose: credentials, history, sessions, caches, project memory,
`~/.claude/plugins`, and files that herdr, Plannotator and pi generate.

## Herdr

The default `herdr` step installs the TUI, Core and Claude integration everywhere.
Arch and CachyOS include Herdr App. On Ubuntu, Debian and Fedora, close Herdr App
and run `sudo ./install.sh herdr-app` to include the GUI and launcher.
It reads the latest [TUI](https://herdr.dev/latest.json), [App](https://releases.herdr.dev/app/latest.json)
and [Core](https://releases.herdr.dev/core/latest.json) manifests for Linux x86-64 or ARM64
and checks each download against its published SHA-256 before replacing a binary. Missing
builds fail the step. Rerun to upgrade or set `SKIP_UPGRADE=1` to keep installed versions.
Tools found outside `~/.local/bin` stay under their existing manager.

Put `~/.local/bin` on PATH. Run `herdr` for the TUI or open **Herdr** in the desktop launcher
(`herdr-app`). The session picker uses `herdr-core` through `hc`. An existing `hc` wins.
Restart running instances after upgrades. The installer starts no sessions or services.

The GUI installation links missing Herdr settings, scripts, Gruvbox Material theme, tmux layout
and built mods even without Stow. The full Stow step still backs up conflicts as usual.
Only missing layout, agent ordering and issue, PR and Forgejo scope preferences are seeded
in local `shared.json`. Sessions, credentials, window state and generated files stay local.
The Claude integration refreshes its script while preserving existing Claude settings.
Check it with `herdr integration status` and check the GUI binary with `herdr-app --version`.

## Testing the installer

From the repo root, run `pnpm test:install <arch|cachy|fedora|ubuntu|debian|all> [step ...]`. It builds
a fresh image, runs the install as a sudo user, then runs `verify`. The image gets the repo the
way a fresh clone would, plus your uncommitted edits. Logs go to `.local/bin/config/test/logs/`.

- `IDEMPOTENCY=1` installs twice and fails if the second run changed anything.
- `TEST_HOST_NETWORK=1` shares the host network during build and run on hosts without Docker bridge support. Use only on a trusted network.
- `PRESEED=1` checks Stow backups and key reuse on Arch and CachyOS. On the three
  application plans it seeds desktop settings, autostart, a display manager link and a
  session entry before a default run. Default runs compare desktop state even without seeding.
- `NO_VERIFY=1` skips verify, for when you run only some steps.

A run also fails if the install modified the repo checkout.

## Stowing by hand

`.stowrc` targets `~` with `--no-folding`, so only files are linked. Existing directories are
merged rather than replaced, and apps that write logs next to their config never write into the
repo. `.stow-local-ignore` keeps repo-only files out of `$HOME`.

```sh
cd ~/Projects/dots
stow -n -v .                     # dry run
stow .                           # link dotfiles
node .local/bin/config/src/link-skills.ts --dry-run  # preview shared and Claude links
node .local/bin/config/src/link-skills.ts  # link whole skill directories for Codex
stow --ignore='hypr' .           # skip parts that don't apply
stow -R .                        # relink after adding or removing files
stow -D .                        # remove Stow links
```

Editing a linked file edits the repo. If an app replaces a link with a regular file or the
dry run reports a conflict, inspect each path and check `git status --short` first. Save
both versions in a private backup outside the checkout, preserving their relative paths.
Compare locally, merge only the settings you want, and keep credentials outside Git. Move
the conflicting regular file aside only after checking the backup. Repeat the dry run,
then stow and verify the link and application before discarding any backup.

## Machine-specific settings

Things that only fit one machine stay out of the repo. The shared configs load them from files
that live only in `$HOME` (with `--no-folding` these directories are real, so nothing lands in
the repo):

- `~/.config/shell/local.sh`: sourced by `.profile`, `.bashrc` and `.zshrc` (`.bash_profile`
  gets it through `.profile`); POSIX sh. Move PATH lines that installers append to the rc files
  (LM Studio's `lms`, for example) here.
- `~/.config/zsh/env.local.zsh` loads from `.zshenv` in every Zsh, including agent and SSH commands.
- `~/.config/zsh/local.zsh` loads last in Zsh. Keep OpenCode PATH and SSH agent selection there.
  Put host-specific `IdentityFile` and `IdentityAgent` directives in `~/.ssh/config.d/`.
- `~/.config/hypr/local/variables.lua`: loaded at the end of `config/variables.lua`, for
  `MONITOR1..3`, `PRIMARY_MONITOR` and `MONITOR_SCALE` (monitor descriptions carry serial
  numbers).
- `~/.config/hypr/local/monitors.lua`: replaces the default rule in `config/monitors.lua` with
  this machine's monitor layout.
- `~/.config/cachy/pkglist.ignore`: packages the pacman hook leaves out of the pkglists, one per
  line.

Run `node .local/bin/config/src/package-drift.ts` from the repo root to compare the two explicit
Behemoth pacman snapshots with the CachyOS packages and AUR steps. Dependencies, groups, optional
steps and host choices can explain differences. Review them before changing the curated lists.
The CachyOS `hooks` step points future transactions at `~/.local/state/dots/pacman`.
After the next transaction, pass `--local` to compare those lists instead. Older hooks still write
to the former, now ignored paths until you rerun the step.
The required Git LFS filter needs `git-lfs` on PATH even on machines set up by hand.

Claude's `autoMode`, `remoteControlAtStartup` and generated Orca hook groups stay local.
Enable remote control and Orca on each machine where you want them. Pi keeps provider, model and changelog state
in `~/.pi/agent/settings.json`. `.gitattributes` runs both through `local-keys.sh`, a git filter
that keeps those keys on disk but out of diffs and commits (for pi, only `packages` and `skills` are shared),
and puts them back after a checkout or pull. The filter is per clone: the installer's dotfiles
step registers it, and after a manual clone run `.local/bin/config/local-keys.sh install`. If
`git status` lists one of these files while `git diff` is empty, only local keys changed: `git
add` it to refresh the index (nothing gets staged). To cover another file, add it to
`.gitattributes` and to `local-keys.jq`.

## Repo tooling

The dev tooling lives at the repo root and isn't stowed: one pnpm `package.json`, TypeScript,
Prettier and markdownlint. It needs Node 24+, pnpm, Git, GNU Stow, `jq`, sh, Bash, Zsh and ShellCheck. The default check includes `pnpm test:pi:unit`, which runs without an installed Pi or live sessions.

```sh
pnpm install
pnpm check    # lint, typecheck, tests, JSON, skills, shell scripts, built Herdr mods
pnpm format
```

## Restoring desktop preferences

Run these commands as the desktop user from the installer directory. Both preview by default.
Add `--apply` to the command whose changes you want. Neither tool replaces existing files.

```sh
node src/wallpapers.ts
node src/host.ts behemoth
```

The wallpaper export checks all 502 paths against the Git tree at `f0af61687` and copies missing
blobs into `~/Pictures/walls` on request. It stops on conflicts and verifies every copy. Keep
that revision available in a full clone. A shallow clone without the tree needs the original
history. Leave the collection tracked until an independent archive is available and every
machine has migrated. Dropping the files now would break Stow links and leave their size in
Git history. The shared Noctalia fallback remains `~/.config/walls/gruvbox1.png`.

Run the Behemoth preview inside the target session. It reads `XDG_CURRENT_DESKTOP`.
Only Hyprland gets a scale override and the Pictures wallpaper when available. All sessions
get XDG autostart entries for T3 Code, 1Password and Remmina (guarded by `TryExec`),
Git's global ignore for local Claude settings and installed launchers only for associations.
Zen takes precedence over Firefox, including Debian ESR, Flatpak and Ubuntu Snap variants.
GNOME uses Nautilus. Other sessions use Dolphin when installed. Plain text uses GNOME Text
Editor. Consumers of `xdg-terminals.list` prefer Ghostty, then Kitty. Existing files win
in full. Remove only files reported as created to undo file seeding.

- **GNOME** uses dconf and gsettings when available. The preview lists unset, writable
  keys for Print, Super+Shift+Q to close a window, adaptive mouse acceleration, audio amplification, banners, screen locking,
  calendar week numbers and the 12-hour clock. Bibata Modern Ice at 24 and Papirus Dark
  require installed themes. Use `dconf reset /path/printed/by/preview` for an individual
  newly set key. Keep native blanking, suspend, power profiles, keyboard layout and Shell
  widgets.
- **Hyprland** uses the tracked bindings for Print, window and region capture, media keys
  and locking. Noctalia owns Swash capture, notification scale, widgets and idle actions
  (lock at 20 minutes, display off at 50, lock and suspend at 150). UWSM supplies Bibata.
  Keep device-specific input in `hypr/local/inputs.lua`.
- **Local state** stays local. Dolphin's existing configuration supplies dialog and menu
  preferences. No intentional Firefox user.js, PipeWire or WirePlumber overrides were
  found. Leave browser profiles, audio routes, volumes and Bluetooth pairings alone.
  The separate auto-cpufreq step can change Bluetooth auto-enable.
  Use `~/.config/hypr/local/inputs.lua` for device rules after shared input defaults.

The installer reads the same profile for the hostname only. An explicit `SETUP_HOSTNAME`
wins. No profile opens network ports. Keep any site exceptions in a private host runbook
and review them against the firewall checks.

After regenerating Noctalia templates, run `node --test src/colors.test.ts` and review
the rendered diff. The test compares the terminal palettes and GTK and Qt foreground and
background roles with the selected palette.

## Git identity on each machine

The shared Git config includes `~/.config/git/local.inc` last. The Git step fills missing
identity fields there after Stow. Keep account names, private hosts and credential helper
sections in that file. On other machines, save those sections from the old config privately
before updating. Restore only the settings appropriate to the host. Use
`git config --global --includes --get user.name` to check the result. For edits, use
`git config --file ~/.config/git/local.inc` with the key and value to avoid writing through
the Stow link.

## Standalone applications

Ubuntu 26.04, Debian 13 and Fedora 44 use the same CLI defaults. Run
`sudo ./install.sh` to install Node LTS via nvm, pnpm, Herdr TUI and Core, Claude Code,
Plannotator, OpenCode and Codex. Missing command links go in `~/.local/bin`.
Run `./install.sh verify` to check the defaults. The installer leaves the login shell,
hostname, system policy, desktop, autostart and display manager alone. No graphical
session is required. Skip the separate host profile and manual Stow instructions on servers.

Use `./install.sh --list` for this distro. Naming steps selects only those steps.
All three offer `herdr-app`, `t3code` and `browse`. Ubuntu and Fedora also offer
`apps` (GUI applications including Steam), `browsers` and `1password`.
These can enable additional package repositories. Steam also enables i386 on Ubuntu.
For Flathub applications run `sudo ./install.sh flatpaks` on Ubuntu or
`sudo ./install.sh flatpak` on Fedora. Ubuntu also offers `flathub` for the remote alone.

- `claude` uses [Claude Code's native installer](https://claude.ai/install.sh) and its
  manifest checksum and default update channel. `agents` uses the
  [Plannotator installer](https://plannotator.ai/install.sh) in minimal mode with release
  checksums. These HTTPS installer scripts track upstream. Codex and OpenCode use pnpm's
  registry integrity checks and default tags for `@openai/codex` and `@opencode/cli`.
  CachyOS gets OpenCode from its repository. Check for v2 with `opencode --version`.
- `sudo ./install.sh t3code browse` opts into either or both tools by name on all five
  platforms. Existing commands on the installer search path win. T3 Code uses the
  [v0.1.17 AppImage](https://github.com/pingdotgg/t3code/releases/tag/v0.1.17) as
  `~/.local/bin/t3code`. The step installs runtime dependencies and extracts the launcher and
  icon without overwriting existing entries. Ensure the desktop session includes that directory
  on PATH and
  supports AppImages (FUSE). Update both architecture hashes in `src/steps/standalone.ts`
  against the GitHub release asset digests when bumping versions.
- [Browse](https://github.com/anomalyco/browse) uses the stable channel. Review
  [the bootstrap](https://opencode.ai/browse/install) before changing its pinned SHA-256
  (trim surrounding whitespace first). It checks the downloaded archive. The step skips
  setup. Run `browse install` interactively to choose agents and pair the browser.
- On Arch and CachyOS, run `sudo ./install.sh vscode` after `aur` to restore the IDs in
  `vscode-extensions.txt`. This installs the latest compatible version of each missing
  extension and preserves existing versions and local additions.
  The list includes Gruvbox Glass for dark mode and
  [Vibrancy Continued](https://marketplace.visualstudio.com/items?itemName=illixion.vscode-vibrancy-continued)
  for background transparency. Hyprland supplies the blur.
  Press F1, run **Reload Vibrancy**, and restart VS Code. Repeat after VS Code updates.
  The extension patches VS Code files and may need elevated permissions. To undo the
  patch, run **Disable Vibrancy** before uninstalling.
- `sudo ./install.sh antigravity` selects the signed CachyOS package. Elsewhere use the
  Linux **App** tarball for your architecture from [Google's releases](https://antigravity.google/releases/).
  The historical APT and RPM feeds are for 1.x. Keep updates and login with the app.
