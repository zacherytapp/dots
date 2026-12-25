#!/usr/bin/env node
/**
 * PreToolUse guard that stops Claude from skipping git hooks. TypeScript port
 * of the `block-no-verify` package the salesforce-claude-code hooks run via
 * npx.
 *
 * Denies, for commit / push / pull / merge / am / cherry-pick / rebase / revert:
 *  - `--no-verify` (and `--no-verify=…`)
 *  - `git commit -n`, including short-flag clusters like `-anm "msg"`
 *  - `git -c core.hooksPath=…` overrides
 *  - `HUSKY=0`, `HUSKY_SKIP_HOOKS=1` or `SKIP=…` env prefixes, also after
 *    wrappers such as `env`, `sudo` or `nice -n 5`
 *
 * The same goes for a script the command writes in a heredoc and then runs, a heredoc fed to a
 * shell, and `bash -c '…'`. A script written by an earlier command is not read.
 *
 * Other quoted text (commit messages, heredoc bodies) is ignored. Pre-commit and
 * pre-push failures should be fixed, not bypassed; the user can still run the
 * command themselves.
 *
 * Disable with CLAUDE_DISABLED_HOOKS=git-guard. Fails open.
 */

import { isRecord, preToolUse, runHook, str } from "./lib/hook-io.ts";
import type { HookEvent, HookOutput } from "./lib/hook-io.ts";

export const ID = "git-guard";

const HOOKED = new Set([
  "commit",
  "push",
  "merge",
  "am",
  "cherry-pick",
  "rebase",
  "revert",
  "pull",
]);
/** git commit short options that consume the next argument (or the rest of the cluster). */
const COMMIT_ARG_SHORT = new Set(["m", "F", "c", "C", "t", "u", "S"]); // u/S take attached values only
const GLOBAL_WITH_ARG = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--exec-path",
  "--config-env",
]);

/**
 * Split into simple-command segments at unquoted separators (newline, ;, &, |,
 * parens, backticks, $( ), with heredoc bodies removed. Quoted text stays
 * inside its segment, so a commit message mentioning --no-verify is ignored.
 */
export function segments(command: string): string[] {
  // Keep the rest of the opening line: `cat > msg <<EOF && git commit …` runs that commit.
  const text = command.replace(
    /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)??\s*\2\s*(?:\n|$)/g,
    "$3\n",
  );
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\" && quote === '"') cur += ch + (text[++i] ?? "");
      else {
        if (ch === quote) quote = null;
        cur += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
    } else if (ch === "\\") {
      cur += ch + (text[++i] ?? "");
    } else if (/[\n;&|()`]/.test(ch) || (ch === "$" && text[i + 1] === "(")) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.filter((s) => s.trim());
}

/** Shell-ish tokenizer: handles '…', "…" and backslash escapes. */
export function tokenize(segment: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let has = false;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < segment.length) cur += segment[++i];
      else cur += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      has = true;
    } else if (ch === "\\" && i + 1 < segment.length) {
      cur += segment[++i];
      has = true;
    } else if (/\s/.test(ch)) {
      if (has || cur) tokens.push(cur);
      cur = "";
      has = false;
    } else {
      cur += ch;
      has = true;
    }
  }
  if (has || cur) tokens.push(cur);
  return tokens;
}

const HOOK_SKIP_ENV =
  /^(?:HUSKY=0|HUSKY_SKIP_HOOKS=(?:1|true)|SKIP=\S+|PRE_COMMIT_ALLOW_NO_CONFIG=1)$/;
/** Words that can come before a command, including the shell's own (`then git commit …`). */
const WRAPPERS =
  /^(?:env|command|exec|nice|nohup|time|timeout|sudo|if|then|else|elif|while|until|do|!|\{)$/;

/** The first word of the program itself, and the hook-skipping variables set before it. */
function programStart(tokens: string[]): { at: number; envSkips: string[] } {
  let at = 0;
  const envSkips: string[] = [];
  const skipAssignments = () => {
    while (at < tokens.length && /^[A-Za-z_]\w*=/.test(tokens[at]!)) {
      if (HOOK_SKIP_ENV.test(tokens[at]!)) envSkips.push(tokens[at]!);
      at++;
    }
  };
  skipAssignments();
  // Wrappers may carry their own options (`env -i`, `nice -n 5`) and, for env, assignments.
  while (at < tokens.length && WRAPPERS.test(tokens[at]!)) {
    at++;
    while (at < tokens.length && /^(?:-.*|\d+[smhd]?)$/.test(tokens[at]!)) at++;
    skipAssignments();
  }
  return { at, envSkips };
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const SHELL = /^(?:ba|z|da|k)?sh$/;
const PIPED_TO_SHELL = /\|\s*(?:sudo\s+)?(?:\S*\/)?(?:ba|z|da|k)?sh\b/;

/** What a simple command runs: inline shell code, a script file, or a shell reading stdin. */
function runs(segment: string): { code?: string; file?: string; stdin?: boolean } {
  const tokens = tokenize(segment.trim());
  const [cmd, ...args] = tokens.slice(programStart(tokens).at);
  if (!cmd) return {};
  if (cmd === "." || cmd === "source") return { file: args[0] };
  if (!SHELL.test(baseName(cmd))) return { file: cmd };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (/^-[a-z]*c$/.test(arg)) return { code: args[i + 1] };
    if (/^[-+][a-z]*[oO]$/.test(arg)) i++;
    else if (/^\d*[<>]/.test(arg)) break;
    else if (!/^[-+]/.test(arg)) return { file: arg };
  }
  return { stdin: true };
}

/** Shell code the command runs from a heredoc, a file it wrote with one, or `bash -c`. */
function scriptsRun(command: string): string[] {
  const steps = segments(command).map(runs);
  const files = new Set(steps.flatMap((s) => (s.file ? [baseName(s.file)] : [])));
  const scripts = steps.flatMap((s) => (s.code ? [s.code] : []));

  const lines = command.split("\n");
  for (let i = 0; i < lines.length;) {
    const line = lines[i++]!;
    for (const op of line.matchAll(/(?<!<)<<(-?)\s*(["']?)(\w+)\2/g)) {
      const end = lines.findIndex(
        (l, n) => n >= i && (op[1] ? l.replace(/^\t+/, "") : l) === op[3],
      );
      if (end < 0) break;
      const body = lines.slice(i, end).join("\n");
      i = end + 1;
      const owner = segments(line).find((s) => s.includes(op[0])) ?? "";
      const tokens = tokenize(owner.trim());
      const [cmd = "", ...args] = tokens.slice(programStart(tokens).at);
      const written = [...owner.matchAll(/>\s*["']?([^\s"'<>&|;]+)/g)].map((m) => m[1]!);
      if (cmd === "tee") written.push(...args.filter((a) => !/^[-<>]/.test(a)));
      if (
        runs(owner).stdin ||
        PIPED_TO_SHELL.test(line.slice(op.index)) ||
        written.some((path) => files.has(baseName(path)))
      )
        scripts.push(body);
    }
  }
  return scripts;
}

/** The hook-skipping form in `command`, or in a script it runs, up to a few levels deep. */
export function findBypass(command: string, depth = 0): string | null {
  const direct = directBypass(command);
  if (direct || depth >= 3) return direct;
  for (const script of scriptsRun(command)) {
    const hit = findBypass(script, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function directBypass(command: string): string | null {
  for (const seg of segments(command)) {
    const tokens = tokenize(seg.trim());
    const { at, envSkips } = programStart(tokens);
    let i = at;
    if (tokens[i] !== "git" && !/\/git$/.test(tokens[i] ?? "")) continue;
    i++;

    let hooksOverride = "";
    while (i < tokens.length && tokens[i]!.startsWith("-")) {
      const t = tokens[i]!;
      if (t === "-c" && /^core\.hookspath=/i.test(tokens[i + 1] ?? ""))
        hooksOverride = `-c ${tokens[i + 1]}`;
      if (/^(?:-c|--config-env=)core\.hookspath=/i.test(t)) hooksOverride = t;
      i += GLOBAL_WITH_ARG.has(t) ? 2 : 1;
    }
    const sub = tokens[i];
    if (!sub || !HOOKED.has(sub)) continue;
    if (hooksOverride) return `git ${hooksOverride} ${sub}`;
    if (envSkips.length) return `${envSkips.join(" ")} git ${sub}`;

    for (let j = i + 1; j < tokens.length; j++) {
      const t = tokens[j]!;
      if (t === "--") break;
      if (t === "--no-verify" || t.startsWith("--no-verify=")) return `git ${sub} --no-verify`;
      if (sub === "commit" && /^-[A-Za-z]+$/.test(t)) {
        for (const ch of t.slice(1)) {
          if (ch === "n") return `git commit ${t} (-n is --no-verify)`;
          if (COMMIT_ARG_SHORT.has(ch)) break;
        }
        if (/^-[A-Za-z]*[mFcCt]$/.test(t)) j++; // option value follows as its own token
      }
    }
  }
  return null;
}

export function evaluate(event: HookEvent): HookOutput | null {
  if (str(event.tool_name) !== "Bash") return null;
  const input = isRecord(event.tool_input) ? event.tool_input : {};
  const hit = findBypass(str(input.command));
  if (!hit) return null;
  return preToolUse(
    "deny",
    `${ID}: \`${hit}\` skips git hooks. Fix the hook failure instead (run the failing check, fix the code, and ` +
      "commit again). If the user explicitly wants to bypass hooks, ask them to run the command themselves.",
  );
}

if (import.meta.main) await runHook(ID, "minimal", evaluate);
