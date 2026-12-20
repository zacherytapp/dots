export type Hit = {
  file?: string;
  cwd: string;
  name?: string;
  id: string;
  timestamp: number;
  role: "user" | "assistant" | "call" | "result" | "bash";
  text: string;
  tool?: string;
  toolCallId?: string;
};

export type Part = Omit<Hit, "file" | "cwd" | "name">;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function describe(name: string, args: unknown) {
  if (!record(args)) return name;
  const primary = ["command", "path", "file", "query", "url", "pattern"].find(
    (key) => typeof args[key] === "string",
  );
  const lines = [primary ? `${name}: ${args[primary]}` : name];
  for (const [key, value] of Object.entries(args)) {
    if (key !== primary)
      lines.push(`${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
  }
  return lines.join("\n");
}

// Both live entries and untrusted JSONL go through this projection. Part order
// is also the address of a particular tool call within a persisted entry.
export function extract(entry: unknown): Part[] {
  if (
    !record(entry) ||
    entry.type !== "message" ||
    typeof entry.id !== "string" ||
    !record(entry.message)
  )
    return [];
  const message = entry.message;
  const base = {
    id: entry.id,
    timestamp:
      typeof message.timestamp === "number"
        ? message.timestamp
        : Date.parse(String(entry.timestamp)) || 0,
  };
  if (message.role === "bashExecution" && typeof message.command === "string") {
    return [{ ...base, role: "bash", tool: "bash", text: `!${message.command}` }];
  }
  const blocks = Array.isArray(message.content) ? message.content.filter(record) : [];
  const text =
    typeof message.content === "string"
      ? message.content
      : blocks
          .filter((b) => b.type === "text" && typeof b.text === "string")
          .map((b) => b.text)
          .join("\n");
  if (message.role === "toolResult" && text) {
    return [
      {
        ...base,
        role: "result",
        text,
        tool: typeof message.toolName === "string" ? message.toolName : undefined,
        toolCallId: typeof message.toolCallId === "string" ? message.toolCallId : undefined,
      },
    ];
  }
  if (message.role !== "user" && message.role !== "assistant") return [];
  const parts: Part[] = text ? [{ ...base, role: message.role, text }] : [];
  if (message.role === "assistant") {
    for (const block of blocks) {
      if (block.type !== "toolCall" || typeof block.name !== "string") continue;
      parts.push({
        ...base,
        role: "call",
        tool: block.name,
        text: describe(block.name, block.arguments),
        toolCallId: typeof block.id === "string" ? block.id : undefined,
      });
    }
  }
  return parts;
}
