# pi-team

A local Pi extension wrapping `pi-subagents-lite` 1.21.0. Pi discovers this directory automatically. Run `/reload`, then `/agents`. Do not load Lite separately: both register the same tools. Existing Lite configuration (`~/.pi/agent/subagents-lite.json`) and agent definitions still apply. Settings for unrelated subagent plugins are not imported.

## Team messages

- Coordinator: `Agent({description: "@api Review API", prompt: "Review the API and ask me about ambiguous requirements.", run_in_background: true})`.
- Child to coordinator: `MessageAgent({message: "Should v1 still work?"})`.
- Coordinator or peer to child: `MessageAgent({agent_id: "@api", message: "Yes, keep v1 compatible."})`.
- Use `AgentStatus` for IDs. Handles are the exact, case-sensitive first word of the description, beginning with `@`. Reserve `@coordinator` for the parent. Duplicate handles, including retained sessions, require an ID. `StopAgent` also accepts handles.

Pi runs the agents as separate sessions in the same process. Keep the extension and `MessageAgent` enabled in child tool sets for two-way messaging. Lite automatically backgrounds messaging-enabled agents. Messages steer at turn boundaries or continue retained sessions if capacity allows; submission is not a read receipt. There is no durable mailbox. Final answers go to the coordinator automatically.

## Session counts

The coordinator emits `pi-sessions:children` with `{ count }` on startup, when the running count changes, and in response to `pi-sessions:query`. It checks on child creation and every 500 ms because Lite retains idle sessions for reuse. Brief continuations can fall between checks. Queued agents, idle sessions, workflows, and separate OS processes are not counted.

## Development

From the dots root run `pnpm install --frozen-lockfile`, then `pnpm test:pi` with Node 24+ and `pi` on PATH. The integration test launches Pi with a temporary agent directory and loopback mock model. No paid model required. The wrapper uses internal Lite imports; retest before changing the pinned version.
