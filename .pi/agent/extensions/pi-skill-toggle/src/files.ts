import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getAgentDir, withFileMutationQueue } from "@earendil-works/pi-coding-agent";

// Resolve aliases for identity only. Skill paths are never write targets.
export function skillId(path: string) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

const configPath = () => join(getAgentDir(), "skill-toggle.json");

export async function readModes(): Promise<Map<string, boolean>> {
  let text: string;
  try {
    text = await readFile(configPath(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw error;
  }
  const modes = JSON.parse(text);
  if (
    !modes ||
    typeof modes !== "object" ||
    Array.isArray(modes) ||
    Object.values(modes).some((value) => typeof value !== "boolean")
  ) {
    throw Error(`Invalid Pi skill settings: ${configPath()}`);
  }
  return new Map(Object.entries<boolean>(modes));
}

export async function saveModes(changes: Map<string, boolean | undefined>) {
  const path = configPath();
  await withFileMutationQueue(path, async () => {
    const modes = await readModes();
    for (const [id, manual] of changes) {
      if (manual === undefined) modes.delete(id);
      else modes.set(id, manual);
    }
    const tmp = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(Object.fromEntries(modes), null, 2) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
      await rename(tmp, path);
    } finally {
      await rm(tmp, { force: true });
    }
  });
}
