import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Row = {
  key: string;
  name: string;
  cwd: string;
  status: "working" | "idle" | "stopped" | "waiting";
  children: number;
  desktop?: "local" | "terminal" | "bridge";
  outcome?: "done" | "error" | "aborted";
  failedTask?: string;
  started: number;
  updated: number;
  pane?: string;
  file?: string;
  pid: number;
};

// Linux start ticks identify a process within a boot, even when its PID gets reused.
function owner(pid: number): string | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // The parenthesized command can itself contain spaces and closing parentheses.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    if (fields[0] === "Z" || fields[0] === "X" || !fields[19]) return;
    const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    return `${boot}:${pid}:${fields[19]}`; // stat field 22, counting from state (3)
  } catch {
    return undefined;
  }
}

function valid(row: Row | undefined): row is Row {
  return (
    typeof row?.key === "string" &&
    typeof row.name === "string" &&
    typeof row.cwd === "string" &&
    ["working", "idle", "stopped", "waiting"].includes(row.status) &&
    Number.isInteger(row.children) &&
    row.children >= 0 &&
    Number.isInteger(row.pid) &&
    row.pid > 0 &&
    Number.isFinite(row.started) &&
    Number.isFinite(row.updated) &&
    (row.pane === undefined || typeof row.pane === "string") &&
    (row.file === undefined || typeof row.file === "string")
  );
}

export class Registry {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  write(row: Row): void {
    const key = createHash("sha256").update(row.key).digest("hex");
    const path = join(this.dir, `${key}-${row.pid}.json`);
    const tmp = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify({ owner: owner(row.pid), row }), {
        flag: "wx",
        mode: 0o600,
      });
      renameSync(tmp, path);
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  list(): Row[] {
    const rows = new Map<string, Row>();
    for (const file of readdirSync(this.dir)) {
      if (!file.endsWith(".json")) continue;
      try {
        const { row, owner: saved }: { row?: Row; owner?: string } = JSON.parse(
          readFileSync(join(this.dir, file), "utf8"),
        );
        if (!valid(row)) continue;
        if (row.status === "stopped" || !saved || saved !== owner(row.pid)) {
          row.status = "stopped";
          row.children = 0;
        }
        const previous = rows.get(row.key);
        if (previous) {
          const live = row.status !== "stopped";
          const wasLive = previous.status !== "stopped";
          if (!live && wasLive) continue;
          if (live === wasLive && row.updated <= previous.updated) continue;
        }
        rows.set(row.key, row);
      } catch {
        // One corrupt or concurrently removed record shouldn't hide other sessions.
      }
    }
    return [...rows.values()];
  }
}
