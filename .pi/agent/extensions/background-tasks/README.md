# Background shell tasks for Pi

A personal, POSIX-only Pi extension for scripts, builds, tests, dev servers, and monitoring commands. It is not a subagent launcher, scheduler, PTY, or sandbox. Requires `bash` on PATH.

## Use

Reload Pi with `/reload` after installation or configuration changes.

```text
/bg bash ./scripts/check.sh
/bg python -u ./scripts/job.py
/bg npm run dev
/monitor tail -n 0 -F ./logs/app.log
/tasks
/tasks task-XXXXXX
/tasks stop task-XXXXXX
```

`/tasks` opens a snapshot picker, not a live-updating dashboard. Select a job to print its current output tail. Run it again to refresh. The footer shows the number of running jobs.

The model-facing `background_task` tool has these actions:

| Action    | Required fields | Behavior                                                                                        |
| --------- | --------------- | ----------------------------------------------------------------------------------------------- |
| `start`   | `command`       | Starts a shell command and immediately returns its ID and log path                              |
| `monitor` | `command`       | Starts a shell command and reports new stdout/stderr lines while it runs                        |
| `list`    | none            | Lists this session's tasks                                                                      |
| `output`  | `id`            | Reads the latest output, default 16,000 bytes, maximum 64,000                                   |
| `wait`    | `id`            | Waits for completion, up to `timeoutMs` (default/max 30,000 ms), then returns status and output |
| `stop`    | `id`            | Sends TERM to the process group, then KILL after 500 ms                                         |

Start/monitor accept `label`, `cwd`, `timeoutMs`, and `notify`. Paths are relative to the calling Pi session's cwd. Environment is inherited at launch; this extension never mutates Pi's process-wide cwd or environment.

```json
{
  "action": "start",
  "command": "bash ./scripts/check.sh",
  "label": "Integration checks",
  "timeoutMs": 600000
}
```

```json
{
  "action": "monitor",
  "command": "python -u ./scripts/watch_ci.py",
  "label": "CI status",
  "timeoutMs": 300000
}
```

A monitor script should emit a line only when something worth reporting changes. Use unbuffered or line-buffered output when needed. The extension does not synthesize CI polling or filesystem watches; it runs your chosen command.

## Limits and notifications

- Up to 16 active jobs per session.
- Shell jobs default to no deadline in UI sessions and 30 minutes in headless sessions. Explicit deadlines may be up to two hours; `timeoutMs: 0` disables the shell-job deadline.
- Monitors require a deadline: five minutes by default, up to 30 minutes.
- Combined stdout/stderr logs are capped at **100 MiB per job**. Exceeding the cap stops the job with `stopReason: output-limit`.
- Monitor notifications batch complete lines every two seconds, up to 4,096 characters per batch. Oversized lines and excess events are truncated, with an omission notice. Full accepted output remains in the log. A final incomplete line is flushed when the process closes.
- Completion and monitor notifications request an agent follow-up by default. `notify: false` records them for the next turn without waking the agent. Monitoring can therefore consume model tokens; use a focused script and short deadline.
- Cancelling `wait` does not stop the underlying job. Use `stop` explicitly.
- Exit codes, signals, errors, stop reasons, and timestamps are included in results.
- Process output is untrusted data. Terminal controls are stripped from previews, but raw log files retain the original bytes.
- Logs are private files under `~/.pi/agent/background-tasks/task-*/output.log`. They can contain secrets. Logs are retained after shutdown and are not automatically rotated or expired.

## Subagents

The extension is headless-safe, instance-local, and does not install process-global exit handlers. Each child can use the same `background_task` tool to run shell scripts, inspect output, wait, monitor, and stop its own jobs.

The installed personal settings add the extension via `subagents.defaultSubagentOnlyExtensions`, making it available to both foreground and background native Pi child sessions. They also add `background_task` to the existing shell-capable `worker`, `scout`, `oracle`, and `delegate` allowlists. Read-only roles such as `reviewer` do **not** gain the tool.

Custom agents with explicit tool lists need both entries:

```yaml
tools: read, bash, background_task
subagentOnlyExtensions: /home/zakk/.pi/agent/extensions/background-tasks/index.ts
```

An agent's own `subagentOnlyExtensions` overrides the shared default, so include this path there when needed. Project settings and capability ceilings still apply. External CLI agents do not load Pi extensions.

**Ownership:** tasks belong to the calling session, not to the parent globally. A child cannot stop a parent's job by guessing its ID. Parent `/tasks` does not aggregate child jobs, and child monitor messages go to that child. The child must report results/log paths to its parent using its normal return or supervisor channel.

**Lifetime:** all owned jobs stop on `session_shutdown`, including child completion, interruption, session replacement, and reload. Do not expect a child-started server to survive that child's shutdown; start a shared server in the parent instead. A headless Pi run does not stay alive merely because this extension has a job running; wait for it before returning if needed.

## Claude Code documentation comparison

Reviewed against the official live documentation (not inferred from tool names):

1. [Background Bash commands](https://code.claude.com/docs/en/interactive-mode#background-bash-commands): asynchronous command IDs, output files, task listing/stopping, and exit cleanup.
2. [Background commands and ownership](https://code.claude.com/docs/en/tools-reference#background-commands): foreground-subagent cleanup versus background-subagent lifetime, and unattended execution deadlines.
3. [Monitor tool](https://code.claude.com/docs/en/tools-reference#monitor-tool): scripts emitting output lines as events, default five-minute/max 30-minute watches, cancellation, and subagent ownership.
4. [Tools reference](https://code.claude.com/docs/en/tools-reference): current docs say `TaskOutput` was removed in v2.1.277 in favor of reading output files; `TaskStop` remains.
5. Installed `pi-subagents/docs/agents.md`, sections “Tool and extension selection” and “Extension loading”: foreground children do not discover ambient extensions and explicit tool allowlists require the provider to be loaded.
6. Installed `pi-subagents/docs/extension-api.md`, “Background-work provider API”: multiple child sessions share a process; session shutdown must not exit that process.

| Capability                                                    | This extension                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Run arbitrary shell scripts/processes asynchronously          | Yes                                                                      |
| Return task ID, retrieve output, list, stop                   | Yes; one `background_task` tool plus slash commands                      |
| Receive new monitor output during other work                  | Yes; bounded line batches and follow-up notifications                    |
| Use from native Pi subagents                                  | Yes, with provider + tool configuration                                  |
| Stop owned jobs on child/session shutdown                     | Yes                                                                      |
| Output safety cap                                             | 100 MiB rather than Claude Code's documented 5 GB                        |
| Monitor deadlines                                             | 5 min default / 30 min maximum; no separate 10 min single-prompt cap     |
| Ctrl+B to move an existing foreground Bash call               | Not implemented; Pi's built-in bash is unchanged                         |
| Automatically background a timed-out foreground call          | Not implemented                                                          |
| Preserve a background child's commands after its session ends | Not implemented; conservative session-owned cleanup                      |
| Keep a headless Pi session alive after its final result       | Not implemented                                                          |
| Aggregate parent and child tasks into one task list           | Not implemented                                                          |
| WebSocket monitor source                                      | Not implemented; shell scripts only                                      |
| Catch detached `setsid`/double-fork descendants               | Not guaranteed; cleanup covers the original POSIX process group          |
| Memory-pressure cleanup / process memory cgroups              | Not implemented                                                          |
| Share Bash-specific permission rules automatically            | Not implemented; permission extensions must also cover `background_task` |

Do not use shell `&`, `nohup`, `setsid`, or daemonizing flags inside a job. Run the actual command in the foreground within the managed shell. As with most session-scoped extensions, abrupt host SIGKILL/crashes cannot execute shutdown hooks.

## Validation

```bash
node --test ~/.pi/agent/extensions/background-tasks/*.test.mjs
```

Manager tests cover process execution, streams, failure, cancellation, deadlines, output limits, monitor batching, shutdown, and isolation. Integration tests use the installed Pi extension loader, exercise two isolated headless extension instances, and run the installed subagent launch preflight to verify tool/provider selection without making model calls. They do not claim an end-to-end live-model subagent or interactive TUI test.
