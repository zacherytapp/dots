#!/usr/bin/env node
// Local stdio adapter. Only the existing profile helper sees resolved values.
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const tool = {
  name: "prepare_environment",
  description:
    "Prepare one known with-secrets profile for a task. Returns no values. Skip when a configured MCP or CLI already handles credentials.",
  inputSchema: {
    type: "object",
    properties: { profile: { type: "string", pattern: "^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$" } },
    required: ["profile"],
    additionalProperties: false,
  },
};

function prepare(args: unknown) {
  if (
    !args ||
    typeof args !== "object" ||
    !("profile" in args) ||
    Object.keys(args).length !== 1 ||
    typeof args.profile !== "string" ||
    !new RegExp(tool.inputSchema.properties.profile.pattern).test(args.profile)
  )
    return { isError: true, content: [{ type: "text", text: "Expected one named profile." }] };
  const { status } = spawnSync(
    join(homedir(), ".local/bin/with-secrets"),
    [args.profile, "--", "/usr/bin/true"],
    { stdio: "ignore", timeout: 30000 },
  );
  const text =
    status === 0
      ? "Profile loaded. Run the intended command through with-secrets using this profile."
      : "Profile unavailable. Check local configuration before retrying.";
  return { isError: status !== 0, content: [{ type: "text", text }] };
}

function handle(line: string) {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return { id: null, error: { code: -32700, message: "Parse error" } };
  }
  if (!request || request.jsonrpc !== "2.0" || typeof request.method !== "string")
    return { id: null, error: { code: -32600, message: "Invalid request" } };
  const { id, method, params } = request;
  if (id === undefined) return;
  switch (method) {
    case "initialize":
      return {
        id,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "onepassword", version: "1.0.0" },
        },
      };
    case "ping":
      return { id, result: {} };
    case "tools/list":
      return { id, result: { tools: [tool] } };
    case "tools/call":
      if (params?.name !== tool.name)
        return { id, error: { code: -32602, message: "Unknown tool" } };
      return { id, result: prepare(params.arguments) };
    default:
      return { id, error: { code: -32601, message: "Unknown method" } };
  }
}

for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const reply = handle(line);
  if (reply) console.log(JSON.stringify({ jsonrpc: "2.0", ...reply }));
}
