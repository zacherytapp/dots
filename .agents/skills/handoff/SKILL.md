---
name: handoff
description: Start a new T3 Code thread, Orca chat or background session in Claude Code, OpenCode or Pi with this conversation’s handoff.
argument-hint: "[next session's focus] [on <server> in <directory>]"
disable-model-invocation: true
---

# Handoff

Detect the host from the current session, never from installed binaries. In a T3 Code thread use T3 Code, in an Orca-managed session use Orca, otherwise use the running CLI. The host takes precedence over its embedded agent. Start one fresh conversation in the same workspace. Arguments only specify focus or a remote workspace.

## 1. Check the server

For T3 Code and Orca, resolve a named server and workspace through the host’s linked environments. Ask if ambiguous. Skip SSH for both hosts. For other clients, skip this step unless a server was named.

The work's directory on the server is known only if the user gave it, or this conversation or the project's docs state it for that server. A matching local path doesn't count. Verify it:

```bash
ssh -o BatchMode=yes "$server" 'cd /path/on/server && pwd && git status -sb'
```

**If the directory is unknown or missing, stop and ask the user which one to use.** Launch nothing, there or here. If SSH fails, stop and report it.

## 2. Write the summary

Save it to a new file in the project's `.tmp/` when git ignores it there (`git check-ignore -q .tmp/x`), else in the OS temporary directory. Include:

- The date and time, and a note to recheck branches, PRs, issues and files before acting on them.
- The absolute working directory, branch if applicable, task, constraints, decisions, what is done, what is only proposed, and the next step.
- **Suggested skills** to load, by name.
- An instruction to start now and, if the new agent shares this directory, a warning to preserve concurrent changes from this session.
- For a server: its name and directory, any uncommitted or unpushed work missing there, and the needed content of files that exist only here.

Otherwise, reference specs, plans, issues, commits and diffs by path or URL. Redact secrets and personal information.

## 3. Launch

For native threads, use a short title and send the full redacted summary as the first message. Launch exactly one fresh conversation. Keep the original thread intact. After confirming delivery, report the result and stop without waiting for completion. If unavailable, report the blocker and summary path. Never silently switch hosts.

### T3 Code

Start a new top-level thread. Call `t3_thread_launch` with `title`, `message` and a fresh `clientRequestId`. Inherit project, model and modes. For remote work specify the linked environment and project. The default checkout is the project root. For an existing linked worktree set `workspaceStrategy` to `{"type":"existing_worktree","worktreePath":"<absolute path>"}`. For scratch work use `scratch: true` and include the original working path in the brief. Never delegate or move the current thread.

Check the returned run ID and status. If uncertain, inspect the thread list or read the new thread before retrying with the same request ID. Report failures explicitly. On success give the returned `link` verbatim.

### Orca

Read `~/.agents/skills/orca-cli/SKILL.md` and load its version-matched guide. When it selects `orca-ide` on Linux, prefer `~/.config/orca/linux-orca-cli-shim/orca-ide` if executable (the system launcher can run Electron as Node). Substitute the resolved executable for ORCA. From the work directory use the requested agent or the default from `ORCA agent installed --json`. Set `brief` to the summary path. For a paired server add `--environment <server> --worktree <explicit selector>` to both commands.

```bash
ORCA agent launch --agent "$agent" --surface chat --prompt "$(cat "$brief")" --json
```

Confirm `outcome.kind` is `structured` and `prompt.outcome` is `journaled`. Report the workspace and `outcome.handle`. If Orca started a terminal, report that fallback and delivery status without launching again. For a lost reply, replay only with `--retry-launch <operationId>` or inspect open agents first.

### CLI sessions

For Claude Code, OpenCode and Pi follow the remaining steps. In an unsupported client, or when the command your harness needs isn't on the `PATH` where the agent will run (`command -v claude`, `opencode` plus `jq`, or `pi` plus `tmux`; over SSH for a server), stop: tell the user what is missing and give them the summary's path to start a session themselves.

From the work's directory, set `brief` to the summary's absolute path and `name` to a short title such as `Fix login bug`, then run your harness's command. Add flags that skip permission or trust prompts only if the user asks.

#### On a server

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

#### Claude Code

```bash
claude --bg --name "$name" -- "$(cat "$brief")"
```

Check with `claude logs <id>`; open with `claude attach <id>`.

#### OpenCode

Don't use `opencode run`: it blocks until the agent finishes.

```bash
id=$(opencode api session.create --data "$(jq -n --arg t "$name" --arg d "$PWD" \
  '{title: $t, location: {directory: $d}}')" | jq -er '.data.id') &&
  opencode api session.prompt --param sessionID="$id" --data "$(jq -Rs '{text: .}' "$brief")" &&
  echo "$id"
```

Check with `opencode api session.message.list --param sessionID=<id>`; open with `opencode --session <id>`.

#### Pi

Use a detached tmux session with a unique `slug` of letters, digits and hyphens, such as `pi-fix-login-bug`.

```bash
tmux new-session -d -s "$slug" -c "$PWD" pi --name "$name" "@$brief" "Start the task in the handoff above now."
```

Check with `tmux capture-pane -p -t <slug>`; open with `tmux attach -t <slug>`.

## 4. Confirm CLI sessions

A launch that returns can still have failed, so run the harness's check, over SSH for a server. If it failed, report the error and the summary's path; relaunch only once you know the first agent isn't running.

Then tell the user the session's name, its ID or slug, and the full command that opens it, such as `ssh -t <server> 'cd <directory> && claude attach <id>'`. Leave the work to the new agent.
