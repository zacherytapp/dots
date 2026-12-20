---
name: handoff
description: Hands this conversation to a fresh background agent, here or on a named server, in Claude Code, OpenCode or Pi.
argument-hint: "[next session's focus] [on <server> in <directory>]"
disable-model-invocation: true
---

# Handoff

Summarize this conversation, then launch a background agent of the same harness with the summary as its prompt. Arguments give the next session's focus and, optionally, a server to run it on.

## 1. Check the server

Skip this step if the user named no server.

The work's directory on the server is known only if the user gave it, or this conversation or the project's docs state it for that server. A matching local path doesn't count. Verify it:

```bash
ssh -o BatchMode=yes "$server" 'cd /path/on/server && pwd && git status -sb'
```

**If the directory is unknown or missing, stop and ask the user which one to use.** Launch nothing, there or here. If SSH fails, stop and report it.

## 2. Write the summary

Save it to a new file in the project's scratch directory, or the OS temporary directory if there is none. Include:

- The date and time, and a note to recheck branches, PRs, issues and files before acting on them.
- The task, constraints, decisions, what is done, what is only proposed, and the next step.
- **Suggested skills** to load, by name.
- An instruction to start now and, if the new agent shares this directory, a warning to preserve concurrent changes from this session.
- For a server: its name and directory, any uncommitted or unpushed work missing there, and the needed content of files that exist only here.

Otherwise, reference specs, plans, issues, commits and diffs by path or URL. Redact secrets and personal information.

## 3. Launch

From the work's directory, set `brief` to the summary's absolute path and `name` to a short title such as `Fix login bug`, then run your harness's command. Add flags that skip permission or trust prompts only if the user asks.

### On a server

Copy the summary over, then run the harness's command in the server's login shell, keeping `'EOF'` quoted:

```bash
ssh -o BatchMode=yes "$server" 'f=$(mktemp) && cat >"$f" && echo "$f"' <"$brief"
```

```bash
ssh -o BatchMode=yes "$server" 'exec "$SHELL" -l -s' <<'EOF'
cd '/path/on/server' || exit 1
brief='<the path printed above>'
name='Fix login bug'
# harness command
EOF
```

### Claude Code

```bash
claude --bg --name "$name" -- "$(cat "$brief")"
```

Check with `claude logs <id>`; open with `claude attach <id>`.

### OpenCode

Needs `jq`. Don't use `opencode run`: it blocks until the agent finishes.

```bash
id=$(opencode api session.create --data "$(jq -n --arg t "$name" --arg d "$PWD" \
  '{title: $t, location: {directory: $d}}')" | jq -er '.data.id') &&
  opencode api session.prompt --param sessionID="$id" --data "$(jq -Rs '{text: .}' "$brief")" &&
  echo "$id"
```

Check with `opencode api session.message.list --param sessionID=<id>`; open with `opencode --session <id>`.

### Pi

Use a detached tmux session with a unique `slug` of letters, digits and hyphens, such as `pi-fix-login-bug`. If tmux isn't available, stop and ask the user what to do.

```bash
tmux new-session -d -s "$slug" -c "$PWD" pi --name "$name" "@$brief" "Start the task in the handoff above now."
```

Check with `tmux capture-pane -p -t <slug>`; open with `tmux attach -t <slug>`.

## 4. Confirm

A launch that returns can still have failed, so run the harness's check, over SSH for a server. If it failed, report the error and the summary's path; relaunch only once you know the first agent isn't running.

Then tell the user the session's name, its ID or slug, and the full command that opens it, such as `ssh -t <server> 'cd <directory> && claude attach <id>'`. Leave the work to the new agent.
