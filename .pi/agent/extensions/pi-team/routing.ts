type Teammate = { id: string; display: { description: string } };
type Directory = { listAgents(): Teammate[]; matchAgents(id: string): Teammate[] };

/** Resolve against live records, including retained sessions. Never guess between duplicates. */
export function route(
  tool: "MessageAgent" | "StopAgent",
  input: Record<string, unknown>,
  manager: Directory | null | undefined,
  parent?: { agentId?: string },
): string | undefined {
  const target = typeof input.agent_id === "string" ? input.agent_id.trim() : "";
  if (tool === "MessageAgent" && (input.agent_id == null || target === "@coordinator")) {
    if (!parent) return "The coordinator must specify a teammate.";
    delete input.agent_id;
  } else {
    if (!manager) return "No team is available in this session.";
    if (target.startsWith("@")) {
      const matches = manager
        .listAgents()
        .filter(({ display }) => display.description.trim().split(/\s+/, 1)[0] === target);
      if (!matches.length) return "Unknown teammate. Check AgentStatus for IDs and handles.";
      if (matches.length > 1)
        return `Ambiguous handle. Use an ID: ${matches.map((a) => a.id).join(", ")}`;
      input.agent_id = matches[0].id;
    } else {
      input.agent_id = target;
    }
    if (
      parent &&
      manager.matchAgents(String(input.agent_id)).some((a) => a.id === parent.agentId)
    ) {
      return "Cannot message yourself. Omit agent_id to contact the coordinator.";
    }
  }
  if (tool === "MessageAgent" && typeof input.message === "string" && input.message.trim()) {
    const sender = parent ? `teammate ${parent.agentId}` : "coordinator";
    input.message = `[From ${sender}]\n${input.message.trim()}`;
  }
}
