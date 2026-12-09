// Reads Claude Code's job records on one machine through Herdr's `exec({ on })`: open jobs,
// plus any changed in the last two days (so an agent's state follows it to done). Plain POSIX
// tools; remote machines need nothing installed. Each machine is read on its own, so a slow
// one can't hold back the others (main.ts watches this computer's and polls the rest).
//
// A read is a handful of processes however many jobs there are (one awk prints every record),
// and it is cheap to repeat: the reader is handed the checksum of what it last sent and answers
// "same" when nothing changed, so an unchanged machine costs a few bytes, not every record.

import { exec, machines } from "herdr";
import { parseRead, type JobsRead } from "./jobs-model.ts";

// Claude Code pretty-prints state.json ("state": "done", indented two spaces); the top-level key
// is matched at that indent (or right after the brace when compact) so a nested "state" doesn't
// count. $1 is the checksum of the last answer.
const READER = [
  'cd "$HOME/.claude/jobs" 2>/dev/null || exit 0',
  "files=$({ find . -mindepth 2 -maxdepth 2 -name state.json -mmin -2880;",
  '  grep -LE \'^(\\{| {0,2})"state" *: *"(done|failed)"\' */state.json 2>/dev/null; } |',
  "  sed 's#^\\./##' | sort -u)",
  '[ -n "$files" ] || exit 0',
  // Job ids have no spaces, so the list splits into one argument per file.
  'out=$(awk \'FNR == 1 { id = FILENAME; sub(/\\/.*/, "", id); printf "\\036%s\\n", id } { print }\' $files 2>/dev/null)',
  'sum=$(printf "%s" "$out" | cksum)',
  'if [ "$sum" = "$1" ]; then printf "\\035same\\n"; exit 0; fi',
  'printf "\\035%s\\n%s\\n" "$sum" "$out"',
].join("\n");

/** Connected machines to read jobs on (this computer is `null`, read separately). */
export function jobMachines(): string[] {
  return machines()
    .filter((m) => m.name && m.layout !== "unavailable")
    .map((m) => m.name as string);
}

/**
 * One machine's job records, or "same" when they are what `sum` (the last read's) stood for;
 * null when it can't be reached (the caller keeps what it had).
 */
export async function readJobsOn(machine: string | null, sum = ""): Promise<JobsRead | null> {
  try {
    // A hung ssh must not hold the next read back: give up after 15 s and keep what was seen.
    const r = await exec("sh", ["-c", READER, "sh", sum], {
      on: machine ?? undefined,
      timeout: 15000,
    });
    if (r.code !== 0) return null;
    return parseRead(r.stdout, machine);
  } catch {
    return null;
  }
}
