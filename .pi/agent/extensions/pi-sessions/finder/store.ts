import {
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import { extract, type Hit } from "./extract.ts";
import { matches, trigrams, type Query } from "./query.ts";

type Source = { file: string; inode: string; bytes: number; cwd: string; name: string | null };
type Candidate = Pick<Source, "file" | "cwd" | "name"> & {
  offset: number;
  length: number;
  part: number;
};

function decode(line: Buffer) {
  try {
    return JSON.parse(line.toString("utf8"));
  } catch {
    return undefined;
  }
}

function read(fd: number, offset: number, length: number) {
  const buffer = Buffer.allocUnsafe(length);
  let used = 0;
  while (used < length) {
    const n = readSync(fd, buffer, used, length - used, offset + used);
    if (!n) break;
    used += n;
  }
  return buffer.subarray(0, used);
}

// Scan byte offsets rather than JS character offsets. Keep only one partial
// JSONL record between blocks, even on the initial import of a large file.
function* lines(fd: number, offset: number, size: number) {
  const pending: Buffer[] = [];
  let start = offset;
  while (offset < size) {
    const block = read(fd, offset, Math.min(256 * 1024, size - offset));
    if (!block.length) break;
    let pos = 0;
    while (pos < block.length) {
      const end = block.indexOf(10, pos);
      if (end < 0) {
        pending.push(block.subarray(pos));
        break;
      }
      const last = block.subarray(pos, end);
      const line = pending.length ? Buffer.concat([...pending, last]) : last;
      pending.length = 0;
      yield { entry: decode(line), offset: start, length: line.length, next: offset + end + 1 };
      pos = end + 1;
      start = offset + pos;
    }
    offset += block.length;
  }
  // Leave an unfinished final record for the next refresh.
  if (pending.length) {
    const line = Buffer.concat(pending);
    const entry = decode(line);
    if (entry) yield { entry, offset: start, length: line.length, next: offset };
  }
}

function transaction(db: DatabaseSync, run: () => void) {
  db.exec("BEGIN IMMEDIATE");
  try {
    run();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function update(
  db: DatabaseSync,
  file: string,
  existing: Source | undefined,
  cancelled: () => boolean,
) {
  const stat = statSync(file, { throwIfNoEntry: false });
  if (stat && existing?.inode === String(stat.ino) && existing.bytes === stat.size) return;

  // Another Pi may have appended and indexed the same bytes while we waited.
  transaction(db, () => {
    const prior = db.prepare("SELECT * FROM sources WHERE file=?").get(file) as Source | undefined;
    const current = statSync(file, { throwIfNoEntry: false });
    if (!current) {
      db.prepare("DELETE FROM sources WHERE file=?").run(file);
      return;
    }
    const fd = openSync(file, "r");
    try {
      const { size, ino } = fstatSync(fd);
      const inode = String(ino);
      const resume = prior && prior.inode === inode && prior.bytes <= size;
      if (!resume) db.prepare("DELETE FROM sources WHERE file=?").run(file);
      const source: Source = resume ? prior : { file, inode, bytes: 0, cwd: "", name: null };
      if (source.bytes === size) return;
      const insert = db.prepare(
        "INSERT INTO parts(file,offset,length,part,role,tool,time) VALUES(?,?,?,?,?,?,?)",
      );
      const index = db.prepare("INSERT INTO grams(rowid,text) VALUES(?,?)");
      for (const { entry, offset, length, next } of lines(fd, source.bytes, size)) {
        if (entry?.type === "session" && typeof entry.cwd === "string") source.cwd = entry.cwd;
        if (entry?.type === "session_info")
          source.name = typeof entry.name === "string" ? entry.name : null;
        for (const [part, hit] of extract(entry).entries()) {
          const row = insert.run(
            file,
            offset,
            length,
            part,
            hit.role,
            hit.tool?.toLowerCase() ?? "",
            hit.timestamp,
          );
          index.run(row.lastInsertRowid, hit.text.toLowerCase());
        }
        source.bytes = next;
        if (cancelled()) break; // Commit completed lines so typing never discards indexing work.
      }
      db.prepare(
        `INSERT INTO sources VALUES(?,?,?,?,?) ON CONFLICT(file) DO UPDATE SET
        bytes=excluded.bytes, cwd=excluded.cwd, name=excluded.name`,
      ).run(file, inode, source.bytes, source.cwd, source.name);
    } finally {
      closeSync(fd);
    }
  });
}

function preview(row: Candidate) {
  try {
    const fd = openSync(row.file, "r");
    try {
      return extract(decode(read(fd, row.offset, row.length)))[row.part];
    } finally {
      closeSync(fd);
    }
  } catch {
    // Concurrent removal or replacement. The next refresh will reconcile it.
    return undefined;
  }
}

function lookup(db: DatabaseSync, query: Query, cancelled: () => boolean) {
  const match = trigrams(query);
  const rows =
    db.prepare(`SELECT file,cwd,name,offset,length,part FROM parts JOIN sources USING(file)
    WHERE role IN (${query.roles.map(() => "?").join(",")}) AND (?='' OR tool=?) AND instr(lower(cwd),?)
    ${match ? "AND parts.rowid IN (SELECT rowid FROM grams WHERE grams MATCH ?)" : ""}
    ORDER BY time DESC, parts.rowid DESC`);
  const hits: Hit[] = [];
  for (const candidate of rows.iterate(
    ...query.roles,
    query.tool,
    query.tool,
    query.cwd,
    ...(match ? [match] : []),
  )) {
    if (cancelled()) break;
    const row = candidate as Candidate;
    const part = preview(row);
    if (!part || !matches(part.text, query)) continue;
    hits.push({ ...part, file: row.file, cwd: row.cwd, name: row.name ?? undefined });
    if (hits.length === 250) break;
  }
  return hits;
}

export async function searchStore(
  agent: string,
  query: Query,
  cancelled: () => boolean,
): Promise<Hit[]> {
  const cache = join(agent, "cache", "session-finder");
  mkdirSync(cache, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(cache, "index.sqlite"));
  try {
    db.exec(`PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS sources(file TEXT PRIMARY KEY, inode TEXT, bytes INTEGER, cwd TEXT, name TEXT);
      CREATE TABLE IF NOT EXISTS parts(file TEXT REFERENCES sources(file) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
        offset INTEGER, length INTEGER, part INTEGER, role TEXT, tool TEXT, time INTEGER);
      CREATE INDEX IF NOT EXISTS byFile ON parts(file);
      CREATE INDEX IF NOT EXISTS recent ON parts(time);
      CREATE VIRTUAL TABLE IF NOT EXISTS grams USING fts5(text,content='',contentless_delete=1,tokenize='trigram',detail=none);
      CREATE TRIGGER IF NOT EXISTS remove_grams AFTER DELETE ON parts BEGIN
        DELETE FROM grams WHERE rowid=old.rowid;
      END;`);
    const root = join(agent, "sessions");
    const known = db.prepare("SELECT * FROM sources").all() as Source[];
    const files = new Map<string, Source | undefined>(known.map((row) => [row.file, row]));
    if (statSync(root, { throwIfNoEntry: false })) {
      for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
        if (!file.isFile() || !file.name.endsWith(".jsonl")) continue;
        const path = join(file.parentPath, file.name);
        if (!files.has(path)) files.set(path, undefined);
      }
    }
    for (const [file, existing] of files) {
      if (cancelled()) return [];
      try {
        update(db, file, existing, cancelled);
      } catch (error) {
        if (!["ENOENT", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? ""))
          throw error;
      }
      await setImmediate();
    }
    return cancelled() ? [] : lookup(db, query, cancelled);
  } finally {
    db.close();
  }
}
