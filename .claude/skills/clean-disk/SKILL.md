---
name: clean-disk
description: Free disk space on this machine by clearing dev caches, temp dirs, agent leftovers, and pacman/journal/btrfs slack. Use when the disk or /tmp is full, or the user asks to clean up disk space or caches.
---

# Clean disk

All cleanup runs through one script, so every run makes the same decisions:

```bash
S=~/.claude/skills/clean-disk/scripts/clean-disk
```

Its tiers (the age thresholds are constants at the top of the script):

- **user**: regenerable caches, stale `/tmp`, and agent leftovers past a fixed age, deleted without asking.
- **system**: pacman, journal, coredumps, flatpak, snapper and btrfs slack; needs root.
- **review**: anything that misses those rules but may matter; the user decides each one.

The script skips any path a live process references (cwd, open fd, argv, environment, docker bind mount).

## Steps

1. **Scan.** Run `$S scan`, a dry run that prints each tier and refreshes the review list. Tell the user how much the user tier would free, plus anything surprising.
2. **Run the user tier.** Run `$S run`. It prints disk usage before and after, then the fresh review list. When it reports `skipped: <process> running`, say which process blocked which cache; the user can close it and rerun.
3. **System tier.** It needs a sudo password: show `$S system --dry-run`, then hand the user `! sudo ~/.claude/skills/clean-disk/scripts/clean-disk system`. The btrfs balance can take minutes.
4. **Review.** Every review row gets an answer: **remove**, **keep** (never ask again), or **later** (ask next run). Ask with AskUserQuestion, multiSelect and grouped by kind, putting the path, size and detail line (`merged into main: yes`, `N uncommitted`, `OPEN in a running process`) in each option. Then run `$S remove PATH…`, `$S remove --force PATH…` only for a worktree whose uncommitted changes the user agreed to lose, and `$S keep PATH…`. When the user approves the same kind of row run after run, offer to make it a rule.
5. **Report.** Give the space freed per tier (the tail of `~/.local/state/clean-disk/history.log`), the `df` figures before and after, and anything skipped or deferred. Totals are apparent sizes; btrfs compresses, so the `df` change is the real on-disk number.

## Changing the script

The script is the only thing that deletes files. For a recurring cache or temp pattern with no rule, add a rule to `scripts/clean-disk` instead of deleting by hand: regenerable things in the user tier, anything with possible user value in a review collector. Add a case to the repo-only `scripts/test-clean-disk` in the dots checkout and run it until it passes; it uses a throwaway home. State lives in `~/.local/state/clean-disk/`.
