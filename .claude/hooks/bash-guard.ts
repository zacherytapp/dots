#!/usr/bin/env node
/**
 * PreToolUse hook for Bash: a catch-net for dangerous or credential-leaking
 * shell commands.
 *
 * Adapted from the dwarvesf/claude-guardrails PreToolUse hooks (destructive
 * delete, pipe-to-shell, exfiltration hosts, permission escalation,
 * scan-commit.sh) and the old ~/.claude/hooks/security-guard.ts.
 *
 * Denied (Claude is told why and asked to leave it to the user):
 *  - piping or substituting a download into a shell or interpreter;
 *  - recursive rm of /, a system dir, $HOME, an ancestor of $HOME, or the
 *    working directory or one of its parents, and emptying (`rm -rf *`) one
 *    of those or a git repository's top level;
 *  - starting a coding agent with its permission checks or hooks disabled;
 *  - sending traffic to known request-capture or exfiltration hosts (the host
 *    in a pipeline with curl/wget/nc/ssh/an interpreter, not in grep or echo);
 *  - shell reads of private keys and credential files (ssh, gpg, age, cloud
 *    and package-manager credentials, .env files); `ssh -i <key>` is fine;
 *  - `git commit` whose staged diff contains a vendor-format credential.
 *
 * Asked (the user confirms in the permission prompt):
 *  - force or destructive git push, except deleting ordinary remote branches by name, or
 *    --force-with-lease to them. When only a plain force flag or an unreadable name stands in
 *    the way, it is denied and Claude is asked to rewrite it;
 *  - git commands that discard uncommitted work (reset --hard, clean -f,
 *    checkout/restore of paths, stash drop/clear); the reset, checkout and
 *    restore checks pass when git status shows nothing to lose, and all but
 *    stash pass in a disposable checkout (a worktree, .tmp/ or /tmp). A stash drop
 *    passes when the command finds the stash by its message or checks its SHA. When the
 *    directory can't be read from the command, it is denied and Claude is asked
 *    to write the path out;
 *  - force-deleting a main or release branch (other branches can be restored
 *    from the reflog);
 *  - `git commit` whose diff has a heuristic secret match, except 64-hex values
 *    that nothing marks as a key, outside .env-style files: those are hashes. In a
 *    merge, lines that either side already has don't count;
 *  - dd whose output can't be read from the command, and fdisk;
 *  - rm, rmdir, shred, unlink, chmod and chown. These used to be settings.json
 *    `ask` rules, but an ask rule prompts even in auto mode; this check is
 *    skipped there. T3 Full Access also skips routine rm, rmdir, unlink and chmod
 *    prompts.
 *
 * Pattern matching over shell text is best-effort and can be evaded by
 * wrappers, scripts, or obfuscation: the sandbox and permission rules are the
 * boundary. Any internal error allows the command: this hook fails open.
 *
 * Runs on Node's built-in TypeScript type stripping (erasable syntax only).
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { findSecrets, formatFindings } from "./secret-guard.ts";
import { WARN_ONLY_MODES, isRecord, preToolUse, realPath, runHook } from "./lib/hook-io.ts";
import type { HookOutput } from "./lib/hook-io.ts";

const HOME = homedir();

interface HookEvent {
  cwd?: unknown;
  permission_mode?: unknown;
  tool_input?: unknown;
  tool_name?: unknown;
}

export interface Verdict {
  decision: "deny" | "ask";
  reason: string;
}

// ---------------------------------------------------------------------------
// Shell text helpers (a small recognizer, not a parser)
// ---------------------------------------------------------------------------

interface Pipeline {
  segments: string[];
  /** Ids of the subshells it runs in, outermost first. */
  scope: number[];
  /** The operator before it: && || ; & ( ) or a newline ("" at the start). */
  joiner: string;
}

/**
 * Split on unquoted ; & && || ( ) and newlines into pipelines, and each pipeline on | into
 * segments. Redirections (2>&1, &>file) are not separators.
 */
function scopedPipelines(command: string): Pipeline[] {
  const out: Pipeline[] = [];
  let pipeline: string[] = [];
  let scope: number[] = [];
  let scopes = 0;
  let joiner = "";
  let token = "";
  let quote = "";
  const endSegment = () => {
    if (token.trim()) pipeline.push(token.trim());
    token = "";
  };
  const endPipeline = (next = "") => {
    endSegment();
    if (pipeline.length > 0) out.push({ segments: pipeline, scope, joiner });
    // `a &&` followed by a line break or a subshell continues the list.
    if (pipeline.length > 0 || (next !== "\n" && next !== "(")) joiner = next;
    pipeline = [];
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      token += ch;
      if (ch === quote) quote = "";
      else if (ch === "\\" && quote === '"' && i + 1 < command.length) token += command[++i];
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      token += ch;
    } else if (ch === "\\" && i + 1 < command.length) {
      token += ch + command[++i];
    } else if (ch === "|") {
      if (command[i + 1] === "|") {
        i++;
        endPipeline("||");
      } else {
        if (command[i + 1] === "&") i++; // |&
        endSegment();
      }
    } else if (ch === "&" && (command[i - 1] === ">" || command[i - 1] === "<")) {
      token += ch; // 2>&1
    } else if (ch === "&" && command[i + 1] === ">" && command[i - 1] !== "&") {
      token += ch; // &>file
    } else if (ch === "&" && command[i + 1] === "&") {
      i++;
      endPipeline("&&");
    } else if (ch === ";" || ch === "&" || ch === "\n" || ch === "(" || ch === ")") {
      endPipeline(ch);
      if (ch === "(") scope = [...scope, ++scopes];
      else if (ch === ")") scope = scope.slice(0, -1);
    } else {
      token += ch;
    }
  }
  endPipeline();
  return out;
}

const splitPipelines = (command: string): string[][] =>
  scopedPipelines(command).map((pipeline) => pipeline.segments);

/** Split on unquoted ; & | ( ) and newlines, plus the bodies of `...` substitutions. */
export function segments(command: string): string[] {
  const out = splitPipelines(command).flat();
  // $(...) bodies are already split out by the parens above; backtick bodies are not.
  for (const [, inner] of command.matchAll(/`([^`]*)`/g)) out.push(...segments(inner));
  return out;
}

/** Bodies of $(...) inside double quotes, which `segments` leaves in place. */
function quotedSubstitutions(segment: string): string[] {
  const out: string[] = [];
  let quote = "";
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote === "'") {
      if (ch === "'") quote = "";
    } else if (ch === "\\") {
      i++;
    } else if (ch === "'" && !quote) {
      quote = ch;
    } else if (ch === '"') {
      quote = quote ? "" : ch;
    } else if (quote === '"' && ch === "$" && segment[i + 1] === "(") {
      let depth = 1;
      let j = i + 2;
      for (; j < segment.length && depth > 0; j++) {
        if (segment[j] === "(") depth++;
        else if (segment[j] === ")") depth--;
      }
      out.push(segment.slice(i + 2, depth === 0 ? j - 1 : j));
      i = j - 1;
    }
  }
  return out;
}

const SHELL_NAME = /^(?:ba|z|da|k|fi|c|tc|a|mk)?sh$/;

/** The program text a segment runs inline: `sh -c '<script>'` or `eval <words>`. */
function inlineScript(segment: string): string | null {
  const argv = commandWords(segment);
  if (argv.length < 2) return null;
  const cmd = baseName(argv[0]);
  if (cmd === "eval") return argv.slice(1).join(" ");
  if (!SHELL_NAME.test(cmd)) return null;
  let sawC = false;
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-o" || arg === "+o") i++;
    else if (/^-[a-zA-Z]*c[a-zA-Z]*$/.test(arg)) sawC = true;
    else if (!arg.startsWith("-") && !arg.startsWith("+")) return sawC ? arg : null;
  }
  return null;
}

/**
 * Every pipeline to check: the top level plus the bodies of backtick and quoted $(...)
 * substitutions and of `sh -c` / `eval` scripts.
 */
export function pipelines(command: string, depth = 0): string[][] {
  const out = splitPipelines(command);
  if (depth > 4) return out;
  const nested = [...backtickBodies(command), ...out.flat().flatMap(nestedCommands)];
  for (const inner of nested) out.push(...pipelines(inner, depth + 1));
  return out;
}

/** Taken from the whole command: a body with a ; in it spans several segments. */
const backtickBodies = (command: string): string[] =>
  [...command.matchAll(/`([^`]*)`/g)].map((m) => m[1]);

/** Commands inside one segment: quoted $(...) bodies, `sh -c` and `eval` scripts. */
function nestedCommands(segment: string): string[] {
  const script = inlineScript(segment);
  return script === null ? quotedSubstitutions(segment) : [...quotedSubstitutions(segment), script];
}

/** Shell words with quotes removed; adjacent quoted and unquoted parts join (`"$HOME"/x`). */
function words(segment: string): string[] {
  const out: string[] = [];
  let word = "";
  let inWord = false;
  let quote = "";
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote) quote = "";
      else if (ch === "\\" && quote === '"' && /["\\$`]/.test(segment[i + 1] ?? ""))
        word += segment[++i];
      else word += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
    } else if (ch === "\\" && i + 1 < segment.length) {
      if (segment[++i] === "\n") continue; // line continuation
      word += segment[i];
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) out.push(word);
      word = "";
      inWord = false;
    } else {
      word += ch;
      inWord = true;
    }
  }
  if (inWord) out.push(word);
  return out;
}

const WRAPPERS = new Set([
  "sudo",
  "doas",
  "env",
  "command",
  "exec",
  "nice",
  "nohup",
  "time",
  "builtin",
]);
/** Reserved words that can precede a command in the same segment (`then rm -rf ~`). */
const RESERVED = new Set(["if", "then", "else", "elif", "while", "until", "do", "!", "{"]);

/** Words after leading VAR=value assignments, reserved words and sudo/env/exec/... wrappers. */
function commandWords(segment: string): string[] {
  const all = words(segment);
  let i = 0;
  while (i < all.length) {
    const w = all[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || RESERVED.has(w)) i++;
    else if (WRAPPERS.has(w)) {
      i++;
      while (i < all.length && all[i].startsWith("-")) i++;
    } else break;
  }
  return all.slice(i);
}

/** Options of package runners, xargs and timeout that take a separate value. */
const RUNNER_OPTION_VALUES = new Set([
  "-p",
  "--package",
  "-I",
  "-L",
  "-n",
  "-P",
  "-d",
  "-E",
  "-s",
  "-a",
  "-k",
  "--signal",
  "--kill-after",
]);

/** `commandWords` past package runners (npx, pnpm dlx, bunx, ...), xargs and timeout. */
export function programWords(segment: string): string[] {
  let argv = commandWords(segment);
  for (let round = 0; round < 4 && argv.length > 0; round++) {
    const cmd = baseName(argv[0]);
    let i = 0;
    if (["npx", "pnpx", "bunx", "uvx", "xargs", "timeout"].includes(cmd)) i = 1;
    else if (
      (["npm", "pnpm", "yarn"].includes(cmd) && ["exec", "dlx", "x"].includes(argv[1])) ||
      (cmd === "bun" && argv[1] === "x")
    )
      i = 2;
    if (i === 0) break;
    while (i < argv.length && argv[i].startsWith("-"))
      i += RUNNER_OPTION_VALUES.has(argv[i]) ? 2 : 1;
    if (cmd === "timeout") i++; // the duration
    argv = argv.slice(i);
  }
  return argv;
}

function baseName(word: string): string {
  return word.slice(word.lastIndexOf("/") + 1);
}

function expandPath(raw: string, cwd: string): string {
  const expanded = raw
    .replace(/^~(?=\/|$)/, HOME)
    .replace(/^\$\{HOME\}(?=\/|$)/, HOME)
    .replace(/^\$HOME(?=\/|$)/, HOME);
  return resolve(isAbsolute(expanded) ? expanded : join(cwd, expanded));
}

function isWithin(path: string, root: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

// ---------------------------------------------------------------------------
// Inert text: data that is quoted or written to a file, never executed
// ---------------------------------------------------------------------------

/** Commands that only write a heredoc to stdout or a file. */
const HEREDOC_SINKS = new Set(["cat", "tee"]);
/** Commands that may share a heredoc's line without running its body as a program. */
const HEREDOC_NEIGHBORS = new Set([
  ...HEREDOC_SINKS,
  "echo",
  "printf",
  "true",
  ":",
  "mkdir",
  "chmod",
]);

const MESSAGE_FLAG = String.raw`(?:-[A-Za-z]*[mbtn]|--(?:message|body|title|notes))`;
const SUBSTITUTION = /\$\(|`|<\(|>\(/;

/** A git commit/tag or gh pr/issue/release write: its message arguments are data. */
function hasMessageArgs(segment: string): boolean {
  const git = gitArgs(segment);
  if (git) return git[0] === "commit" || git[0] === "tag";
  const argv = commandWords(segment);
  return (
    argv.length >= 3 &&
    baseName(argv[0]) === "gh" &&
    ["pr", "issue", "release"].includes(argv[1]) &&
    ["create", "edit", "comment"].includes(argv[2])
  );
}

/** Blank quoted message values, unless a double-quoted one runs a substitution. */
function scrubMessages(segment: string): string {
  const re = new RegExp(String.raw`(\s${MESSAGE_FLAG}(?:\s+|=))("(?:[^"\\]|\\.)*"|'[^']*')`, "g");
  return segment.replace(re, (whole, flag: string, value: string) =>
    value.startsWith('"') && SUBSTITUTION.test(value) ? whole : `${flag}""`,
  );
}

/** Whether a heredoc opened after `prefix` and followed by `suffix` only feeds a writer. */
function inertHeredoc(prefix: string, suffix: string): boolean {
  if (suffix.includes("`")) return false;
  let tail = prefix;
  const sub = prefix.lastIndexOf("$(");
  if (sub >= 0) {
    // `-m "$(cat <<'EOF' ... EOF)"` is data only as the value of a message flag.
    const head = prefix.slice(0, sub);
    const flagged = new RegExp(String.raw`\s${MESSAGE_FLAG}(?:\s+|=)"$`).test(head);
    const owner = segments(`${head}"`).at(-1) ?? "";
    return flagged && hasMessageArgs(owner) && /^\s*cat\s*$/.test(prefix.slice(sub + 2));
  }
  if ((tail.match(/['"`]/g) ?? []).length % 2 === 1) return false; // inside a quoted string
  const owner = commandWords(segments(tail).at(-1) ?? "")[0];
  if (!owner || !HEREDOC_SINKS.has(baseName(owner))) return false;
  // Whatever else is chained on the same line must not execute the body either.
  const rest = suffix
    .replace(/\d*[<>]&\d*-?/g, "")
    .split(/[;&|()]+/)
    .slice(1);
  return rest.every((piece) => {
    const word = commandWords(piece.trim())[0];
    return word === undefined || /^[^A-Za-z0-9_./~$-]/.test(word) || HEREDOC_NEIGHBORS.has(word);
  });
}

/** Drop heredoc bodies that are only written out (cat/tee); bodies fed to anything else stay. */
export function stripHeredocs(command: string): string {
  const lines = command.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i++];
    out.push(line);
    for (const op of line.matchAll(/(?<!<)<<(-?)\s*(["']?)([A-Za-z_][\w-]*)\2/g)) {
      const end = lines.findIndex(
        (l, n) => n >= i && (op[1] ? l.replace(/^\t+/, "") : l) === op[3],
      );
      if (end < 0) break; // unterminated: leave everything in place
      const body = lines.slice(i, end);
      // An unquoted delimiter lets the body run $(...) and backticks.
      const expands = op[2] === "" && SUBSTITUTION.test(body.join("\n"));
      const rest = line.slice(op.index + op[0].length);
      if (expands || !inertHeredoc(line.slice(0, op.index), rest)) out.push(...body);
      out.push(lines[end]);
      i = end + 1;
    }
  }
  return out.join("\n");
}

/** The command minus inert data, for the rules that scan raw text. */
export function scrubInert(command: string): string {
  let scrubbed = stripHeredocs(command);
  for (const segment of segments(scrubbed)) {
    if (!hasMessageArgs(segment)) continue;
    const clean = scrubMessages(segment);
    if (clean !== segment) scrubbed = scrubbed.split(segment).join(clean);
  }
  return scrubbed;
}

// ---------------------------------------------------------------------------
// Deny rules
// ---------------------------------------------------------------------------

const SHELLS = String.raw`(?:sudo\s+(?:-\S+\s+)*)?(?:\S*/)?(?:ba|z|da|k|fi|c|tc)?sh|(?:\S*/)?(?:python[0-9.]*|node|perl|ruby|php|deno|bun)`;
const DOWNLOADERS = String.raw`curl|wget|fetch`;
/** The interpreter runs its program from stdin: no arguments, or only "-", "-s" or "--". */
const FROM_STDIN = String.raw`\s*(?:$|[;&|)]|\s-(?:-|s)?(?=\s|$))`;

/** The first PIPE_TO_SHELL rule also needs a real downloader word, not one in a grep pattern. */
const runsDownloader = (groups: string[][]) =>
  groups.some((pipeline) =>
    pipeline.some((s) => words(s).some((w) => /^(?:curl|wget|fetch)$/.test(baseName(w)))),
  );

const PIPE_TO_SHELL = [
  new RegExp(String.raw`\b(?:${DOWNLOADERS})\b[^\n;&]*\|\s*(?:${SHELLS})(?=${FROM_STDIN})`),
  new RegExp(String.raw`(?:^|[\s;&|(])(?:${SHELLS})\s+(?:-\S+\s+)*<\(\s*(?:${DOWNLOADERS})\b`),
  new RegExp(String.raw`(?:^|[\s;&|(])(?:${SHELLS})\s+-c\s+["']?\$\(\s*(?:${DOWNLOADERS})\b`),
  new RegExp(String.raw`\b(?:eval|source|\.)\s+["']?(?:\$\(|<\()\s*(?:${DOWNLOADERS})\b`),
];

/** Coding agents, as the program name (npm package names included, `@version` stripped). */
const AGENTS = new Set([
  "claude",
  "claude-code",
  "codex",
  "gemini",
  "gemini-cli",
  "opencode",
  "opencode-ai",
  "pi",
  "pi-coding-agent",
]);
const BYPASS_FLAGS =
  /--dangerously-skip-permissions|--allow-dangerously-skip-permissions|--permission-mode[=\s]+["']?bypassPermissions|--dangerously-bypass-approvals-and-sandbox|--yolo\b|disableAllHooks/;

/** A coding agent in command position, started with a bypass flag. */
function agentBypass(segment: string): boolean {
  const argv = programWords(segment);
  if (argv.length < 2) return false;
  const name = baseName(argv[0]).replace(/(?<=.)@[^/]*$/, "");
  return AGENTS.has(name) && BYPASS_FLAGS.test(argv.slice(1).join(" "));
}

const EXFIL_HOSTS =
  /\b(?:webhook\.site|requestbin\.(?:com|net)|pipedream\.net|(?:[a-z0-9-]+\.)?ngrok(?:-free)?\.(?:io|app|dev)|interact\.sh|oast\.(?:fun|me|pro|live|site|online)|oastify\.com|burpcollaborator\.net|canarytokens\.(?:com|org)|hookbin\.com|beeceptor\.com|requestcatcher\.com|transfer\.sh|0x0\.st|termbin\.com|ptpb\.pw)\b/i;

/** Programs that open network connections to hosts named in their arguments. */
const NETWORK_COMMANDS = new Set([
  "curl",
  "wget",
  "wget2",
  "aria2c",
  "http",
  "https",
  "httpie",
  "xh",
  "xhs",
  "nc",
  "ncat",
  "netcat",
  "socat",
  "telnet",
  "websocat",
  "openssl",
  "ssh",
  "scp",
  "sftp",
  "rsync",
  "ftp",
  "lftp",
]);
/** Interpreters: a host in their arguments is a one-liner or script that may fetch it. */
const INTERPRETER = /^(?:python[0-9.]*|node|nodejs|deno|bun|perl|ruby|php|pwsh|powershell)$/;
const GIT_NETWORK = new Set(["clone", "fetch", "pull", "push", "ls-remote", "remote", "submodule"]);

function networkCapable(segment: string): boolean {
  const argv = programWords(segment);
  if (argv.length === 0) return false;
  const cmd = baseName(argv[0]);
  if (NETWORK_COMMANDS.has(cmd) || INTERPRETER.test(cmd)) return true;
  // `sh -c '<script>'` is judged by its script; a bare shell runs whatever it is fed.
  if (SHELL_NAME.test(cmd)) return inlineScript(segment) === null;
  if (cmd === "git") return GIT_NETWORK.has(gitArgs(segment)?.[0] ?? "");
  return false;
}

/** `URL=https://...`, `export URL=...` or `for u in ...`: a value a later command may use. */
function bindsValue(segment: string): boolean {
  const all = words(segment);
  if (all[0] === "for") return true;
  const rest = ["export", "declare", "typeset", "local", "readonly"].includes(all[0] ?? "")
    ? all.slice(1)
    : all;
  return rest.length > 0 && rest.every((w) => w.startsWith("-") || /^[A-Za-z_]\w*=/.test(w));
}

/**
 * An exfiltration host the command sends traffic to: one named in a pipeline with a
 * network-capable command, bound to a variable in a command that has one, or inside a heredoc
 * fed to one. Mentions in grep, git log, echo and the like are left alone.
 */
function exfilHost(command: string, groups: string[][]): string | null {
  const network = groups.map((pipeline) => pipeline.some(networkCapable));
  if (!network.includes(true)) return null;
  for (const [n, pipeline] of groups.entries()) {
    for (const segment of pipeline) {
      const host = EXFIL_HOSTS.exec(segment)?.[0];
      if (host && (network[n] || bindsValue(segment))) return host;
    }
  }
  const heredocFed = groups.flat().some((s) => /<</.test(s) && networkCapable(s));
  return heredocFed ? (EXFIL_HOSTS.exec(command)?.[0] ?? null) : null;
}

const SSH_KEY_LABEL = "an SSH private key";
const SSH_CLIENTS = new Set(["ssh", "scp", "sftp", "sshfs", "autossh", "mosh", "ssh-copy-id"]);
/** `-i <key>` or `-o IdentityFile=<key>`: ssh uses the key to authenticate, it doesn't leak it. */
const SSH_KEY_ARG =
  /(?<=^|[\s"'=])(?:-i\s*|-o\s*["']?IdentityFile[=\s]+)["']?[^\s"';|&]*\.ssh\/id_[A-Za-z0-9_-]+/g;
/** A quoted ssh command line: `rsync -e "ssh -i ..."`, `GIT_SSH_COMMAND='ssh -i ...'`. */
const SSH_COMMAND_STRING = /(["'])(?:[^\s"']*\/)?ssh\s[^"']*\1/g;

/** The segment minus key paths that ssh is only told to authenticate with. */
function withoutSshIdentities(segment: string, cmd: string): string {
  const text = segment.replace(SSH_COMMAND_STRING, (s) => s.replace(SSH_KEY_ARG, ""));
  return SSH_CLIENTS.has(cmd) ? text.replace(SSH_KEY_ARG, "") : text;
}

/** Credential files, with the commands that legitimately take them as an argument. */
const SECRET_PATHS: { re: RegExp; label: string; users: string[] }[] = [
  {
    re: /\.ssh\/id_[A-Za-z0-9_-]+(?!\.pub)(?![A-Za-z0-9_.-])/,
    label: SSH_KEY_LABEL,
    // ssh/scp/sftp pass as `-i <key>` (stripped above); `scp <key> host:` copies the key itself.
    users: ["ssh-add", "ssh-keygen"],
  },
  {
    re: /\.gnupg\/(?:private-keys|secring)/,
    label: "the GnuPG private keyring",
    users: [],
  },
  {
    re: /\bgpg-secret\.asc\b/,
    label: "an exported GnuPG secret key",
    users: [],
  },
  {
    re: /\bage-key\.txt\b|\.config\/sops\/age\/keys\.txt/,
    label: "an age secret key",
    users: ["age", "rage", "sops"],
  },
  {
    re: /\.aws\/credentials\b(?!\.(?:example|sample|template)\b)/,
    label: "AWS credentials",
    users: ["aws"],
  },
  {
    // ~/.claude, and ~/.claude-<account> for a second subscription
    re: /\.claude(?:-[\w-]+)?\/\.credentials\.json\b/,
    label: "Claude Code credentials",
    users: [],
  },
  {
    // v2 keeps logins in the session database, v1 in auth.json
    re: /\.local\/share\/opencode\/(?:auth\.json|opencode[\w-]*\.db)/,
    label: "OpenCode credentials",
    users: [],
  },
  {
    // the terminal's login in ~/.gemini, and T3 Code's own profile per provider
    re: /\b(?:antigravity|jetski-standalone)-oauth-token/,
    label: "Antigravity credentials",
    users: [],
  },
  {
    re: /\.git-credentials\b(?!\.(?:example|sample|template)\b)/,
    label: "stored git credentials",
    users: ["git"],
  },
  {
    re: /(?:~|\$HOME|\$\{HOME\}|\/home\/[^/\s]+)\/\.netrc\b/,
    label: "a .netrc file",
    users: [],
  },
  {
    re: /\.config\/gh\/hosts\.yml\b/,
    label: "GitHub CLI tokens",
    users: ["gh"],
  },
  {
    re: /\.kube\/config\b/,
    label: "a kubeconfig",
    users: ["kubectl", "helm", "k9s", "kubectx"],
  },
  {
    re: /\.docker\/config\.json\b/,
    label: "Docker registry credentials",
    users: ["docker", "podman"],
  },
  {
    re: /(?:~|\$HOME|\$\{HOME\}|\/home\/[^/\s]+)\/\.(?:npmrc|pypirc)\b(?!\.(?:example|sample|template)\b)/,
    label: "package registry credentials",
    users: ["npm", "pnpm", "yarn", "twine", "pip"],
  },
  {
    re: /(?:^|[\s/"'=])\.env(?:\.(?:local|production|prod|staging|development|dev)(?:\.local)?)?(?=$|[\s"';|&)])/,
    label: "a .env file", // ENV_LABEL
    users: ["dotenv", "dotenvx", "docker", "direnv", "cp", "mv", "source", "."],
  },
];

/** File tools have no command-specific exceptions (e.g. ssh -i). */
export function isCredentialPath(path: string): boolean {
  return SECRET_PATHS.some(({ re }) => re.test(path));
}

/** Commands that name a path without reading it (`echo .env >> .gitignore` is fine). */
const LIST_ONLY = new Set([
  "echo",
  "printf",
  "ls",
  "stat",
  "test",
  "[",
  "file",
  "chmod",
  "chown",
  "touch",
  "mkdir",
  "realpath",
  "readlink",
  "du",
  "which",
]);

/** System paths a recursive rm should never target. */
const SYSTEM_DIRS = [
  "/",
  "/bin",
  "/boot",
  "/dev",
  "/etc",
  "/home",
  "/lib",
  "/lib64",
  "/mnt",
  "/opt",
  "/proc",
  "/root",
  "/run",
  "/sbin",
  "/srv",
  "/sys",
  "/usr",
  "/var",
];

/**
 * Inside a project's scratch folder (`…/.tmp/x`), and not a repository or worktree of its own:
 * safe to delete even when it is the working directory.
 */
function isScratch(path: string): boolean {
  return /\/\.tmp\/./.test(path) && !isWithin(HOME, path) && !existsSync(join(path, ".git"));
}

function rmViolation(segment: string, cwd: string): string | null {
  const argv = commandWords(segment);
  if (argv.length === 0 || baseName(argv[0]) !== "rm") return null;
  const args = argv.slice(1);
  if (args.includes("--no-preserve-root")) return "rm --no-preserve-root";
  const recursive = args.some((a) => /^-[a-zA-Z]*[rR]/.test(a) || a === "--recursive");
  if (!recursive) return null;
  let endOfOpts = false;
  for (const arg of args) {
    if (!endOfOpts && arg === "--") {
      endOfOpts = true;
      continue;
    }
    if (!endOfOpts && arg.startsWith("-")) continue;
    if (arg === "") continue;
    if (/[*?[]/.test(arg)) {
      const parent = expandPath(dirname(arg), cwd);
      const last = arg.slice(arg.lastIndexOf("/") + 1);
      // Any glob is dangerous when the directory holds something protected: a system dir,
      // $HOME or an ancestor of it, or a strict ancestor of the working directory. A bare
      // wildcard (`*`, `.*`) empties the directory, so it is also refused at the top of a git
      // repository; emptying an ordinary directory (`cd tmp && rm -rf *`) is left to the
      // rm permission prompt.
      const protectedHit =
        SYSTEM_DIRS.includes(parent) ||
        isWithin(HOME, parent) ||
        (isWithin(cwd, parent) &&
          parent !== cwd &&
          (/^\.?[*?]+$/.test(last) || !isScratch(join(parent, "x")))) ||
        (/^\.?[*?]+$/.test(last) && existsSync(join(parent, ".git")));
      if (protectedHit) return `rm -r ${arg} (globs in ${parent})`;
      continue;
    }
    const target = expandPath(arg, cwd);
    const protectedHit =
      SYSTEM_DIRS.includes(target) ||
      isWithin(HOME, target) || // $HOME or one of its ancestors
      (isWithin(cwd, target) && !isScratch(target)); // the working directory or one of its ancestors
    if (protectedHit) return `rm -r ${arg} (resolves to ${target})`;
  }
  return null;
}

const ENV_LABEL = "a .env file";

/** grep that prints no values: counts, file names, or only upper-case variable names. */
function grepNamesOnly(argv: string[]): boolean {
  const flags = argv.slice(1).filter((a) => a.startsWith("-"));
  if (flags.some((f) => /^-[A-Za-z]*[cqlL]/.test(f) || /^--(?:count|quiet|files-with)/.test(f)))
    return true;
  if (!flags.some((f) => /^-[A-Za-z]*o/.test(f))) return false;
  const pattern = argv.slice(1).find((a) => !a.startsWith("-")) ?? "";
  return pattern.split(/\\?\|/).every((p) => /^\^(?:\[A-Z_\][*+]?|[A-Z_])+=?$/.test(p));
}

/** Commands that name a .env file without printing it. */
function envFileUnread(cmd: string, argv: string[]): boolean {
  switch (cmd) {
    case "rm":
    case "unlink":
      return true; // deleting is covered by the rm confirmation
    case "find":
      return !argv.some((a) => /^-(?:exec|ok)/.test(a));
    case "sed":
      return argv.some((a) => /^(?:-[A-Za-z]*i|--in-place)/.test(a));
    case "jq": {
      // `jq '.env' settings.json` selects a key; the filter is the first plain argument.
      const [filter, ...files] = argv.slice(1).filter((a) => !a.startsWith("-"));
      return /^\.env/.test(filter ?? "") && !files.some((f) => /(?:^|\/)\.env/.test(f));
    }
    case "cut": {
      // Only the names. Without -s, cut prints a line with no `=` whole, e.g. part of a key.
      const options = argv.slice(1).join(" ");
      return (
        /(?:^| )(?:-s(?:d ?=)?|--only-delimited)(?= |$)/.test(options) &&
        /(?:^| )(?:-s?d ?|--delimiter[= ])=(?= |$)/.test(options) &&
        /(?:^| )(?:-f ?|--fields[= ])1(?= |$)/.test(options) &&
        !options.includes("--complement")
      );
    }
    case "ln": // a link that is itself named .env is still guarded
      return /(?:^|\/)\.env$/.test(argv.at(-1) ?? "");
    default:
      return false;
  }
}

/**
 * Take heredoc bodies fed to an interpreter (`python3 - <<'EOF'`) out of the command. They are
 * programs, not shell, and usually edit files whose text mentions `.env`.
 */
function splitScripts(command: string): { shell: string; scripts: string[] } {
  const lines = command.split("\n");
  const shell: string[] = [];
  const scripts: string[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i++];
    shell.push(line);
    const op = /(?<!<)<<(-?)\s*(["'])([A-Za-z_][\w-]*)\2/.exec(line);
    if (!op) continue;
    const owner = programWords(segments(line.slice(0, op.index)).at(-1) ?? "")[0];
    if (!owner || !INTERPRETER.test(baseName(owner))) continue;
    const end = lines.findIndex((l, n) => n >= i && (op[1] ? l.replace(/^\t+/, "") : l) === op[3]);
    if (end < 0) continue;
    scripts.push(lines.slice(i, end).join("\n"));
    i = end;
  }
  return { shell: shell.join("\n"), scripts };
}

/** A script that names a credential file; for .env, one that opens it or keeps its path in a variable. */
function scriptReadsSecret(script: string): string | null {
  for (const { re, label } of SECRET_PATHS) {
    // Only .env is common in code and docs; any mention of the other files counts.
    if (label !== ENV_LABEL) {
      if (re.test(script)) return label;
      continue;
    }
    const path = re.source;
    const read = new RegExp(
      String.raw`\b(?:open|read\w*|Path|load_dotenv)\s*\([^\n]{0,80}?(?:${path})` +
        String.raw`|\b(?:cat|grep|head|tail|source|cp|base64)["',\s]+[^\n]{0,80}?(?:${path})` +
        String.raw`|^(?:(?:const|let|var)\s+)?\w+\s*=\s*(?:["'][^"'\n]*)??(?:${path})`,
      "m",
    );
    if (read.test(script)) return label;
  }
  return null;
}

function secretPathViolation(segment: string): string | null {
  const argv = commandWords(segment);
  if (argv.length === 0) return null;
  // One word is a path mentioned on its own (`` `.env` `` in prose), not a command reading it.
  const mention = argv.length === 1 && !/[<$`]/.test(segment);
  const cmd = baseName(argv[0]);
  if (/^[ef]?grep$/.test(cmd) && !/\$\(|`/.test(segment) && grepNamesOnly(argv)) return null;
  // A literal first search pattern is data. Continue checking every file operand.
  if (
    /^(?:rg|[ef]?grep)$/.test(cmd) &&
    argv[1] &&
    !argv[1].startsWith("-") &&
    !/[<>$`]/.test(segment)
  )
    segment = argv.slice(2).join(" ");
  // `echo "$(cat .env)"` stays one segment (quoted), so a substitution or input redirect
  // inside a list-only command still reads the file.
  const listOnly = LIST_ONLY.has(cmd) && !/\$\(|`|</.test(segment);
  for (const { re, label, users } of SECRET_PATHS) {
    let text = label === SSH_KEY_LABEL ? withoutSshIdentities(segment, cmd) : segment;
    // Writing a .env file (`… > .env`) doesn't read it.
    if (label === ENV_LABEL) text = text.replace(/>>?\s*(?:"[^"]*"|'[^']*'|[^\s;&|"']+)/g, " ");
    if (!re.test(text)) continue;
    if (label === ENV_LABEL && mention) continue;
    if (label === ENV_LABEL && !/\$\(|`|</.test(text) && envFileUnread(cmd, argv)) continue;
    if (listOnly || users.includes(cmd)) continue;
    if (cmd === "git" && label !== "stored git credentials") continue;
    return label;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Ask rules
// ---------------------------------------------------------------------------

function gitArgs(segment: string): string[] | null {
  const argv = commandWords(segment);
  if (argv.length === 0 || baseName(argv[0]) !== "git") return null;
  let i = 1;
  while (i < argv.length && argv[i].startsWith("-"))
    i += ["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(argv[i]) ? 2 : 1;
  return argv.slice(i);
}

/** Where git runs: `from`, moved by the -C options. */
function gitPlace(segment: string, from: Place, command: string): Place {
  const argv = commandWords(segment);
  let place = from;
  for (let i = 1; i < argv.length && argv[i].startsWith("-"); i++) {
    if (argv[i] === "-C" && argv[i + 1]) place = enter(argv[++i], place, command);
    else if (["-c", "--git-dir", "--work-tree", "--namespace"].includes(argv[i])) i++;
  }
  return place;
}

const PROTECTED_BRANCH = /^(?:main|master|develop|trunk|production|release(?:[/-].*)?)$/;

const branchName = (ref: string) => ref.replace(/^(?:refs\/)?heads\//, "");

/** A literal branch name that is neither protected nor a tag (`tags/x`, `v1.2.0`). */
function isOrdinaryBranch(name: string): boolean {
  const branch = branchName(name);
  return (
    /^[\w./-]+$/.test(branch) &&
    !PROTECTED_BRANCH.test(branch) &&
    !/^(?:refs\/|tags\/|v?\d+(?:\.\d+)+)/.test(branch)
  );
}

/**
 * `git push <remote> --delete <branch>…` naming only ordinary branches, as after a merge. A
 * protected branch, a tag, a variable or any other forcing flag still counts as destructive.
 */
function deletesOrdinaryBranches(rest: string[]): boolean {
  if (!rest.includes("--delete") && !rest.includes("-d")) return false;
  const forcing = /^(?:--force|--mirror|--prune|--all|--tags|-[a-zA-Z]*f[a-zA-Z]*)$/;
  if (rest.some((a) => forcing.test(a))) return false;
  const isRedirect = (a: string) => /^&?\d*>/.test(a) || a === "/dev/null";
  const names = rest.filter((a) => !a.startsWith("-") && !isRedirect(a));
  // The first name is the remote. It is checked too, in case an option's value shifted the list.
  return names.length > 1 && names.every(isOrdinaryBranch);
}

/** Push options that don't widen what a --force-with-lease push can overwrite. */
const LEASE_SAFE_OPTION =
  /^(?:--force-with-lease(?:=.*)?|--force-if-includes|--set-upstream|--quiet|--verbose|--porcelain|--(?:no-)?progress|--atomic|--dry-run|-[quvn]+)$/;

/**
 * `git push --force-with-lease <remote> <src>:<branch>…` naming only ordinary branches, as after a
 * rebase: git refuses it when the remote has commits this clone hasn't seen. A push that leaves the
 * branch out, or has any option not listed above, still counts as forced.
 */
function leasesOrdinaryBranches(rest: string[]): boolean {
  const names = leasedPush(rest);
  if (!names) return false;
  // The branches whose expected commit is given: `--force-with-lease=<branch>:<sha>`.
  const pinned = rest
    .map((a) => /^--force-with-lease=([^:]+):./.exec(a)?.[1] ?? "")
    .map(branchName);
  const [remote, ...refs] = names;
  return (
    remote !== undefined &&
    refs.length > 0 &&
    refs.every((ref) => {
      const [source, branch = source, ...more] = ref.split(":");
      return (
        more.length === 0 &&
        // `:<branch>` deletes it, which is fine at a commit the command names.
        (source === "" ? pinned.includes(branchName(branch)) : !source.startsWith("+")) &&
        !/^(?:HEAD|@)$/.test(branch) &&
        isOrdinaryBranch(branch)
      );
    })
  );
}

/** The remote and refs of a --force-with-lease push, or null if it has any other forcing option. */
function leasedPush(rest: string[]): string[] | null {
  if (!rest.some((a) => /^--force-with-lease(?:=|$)/.test(a))) return null;
  const names: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const redirect = /^(?:&|\d*)>[>&|]*(.*)$/.exec(rest[i]);
    if (redirect) {
      if (!redirect[1]) i++; // `> file`: the target is the next word
    } else if (!rest[i].startsWith("-")) names.push(rest[i]);
    else if (!LEASE_SAFE_OPTION.test(rest[i])) return null;
  }
  return names;
}

/** The branch a push without refs updates, or null when git's settings leave any doubt. */
function pushTarget(dir: string, remote?: string): string | null {
  // These push more than the current branch.
  const wide = /^(?:push\.default matching|remote\..*\.(?:push|mirror) .*)$/m;
  const config = gitOutput(dir, ["config", "--get-regexp", "^(push\\.default|remote\\..*)$"]);
  if (config === null || wide.test(config)) return null;
  const ref = gitOutput(dir, ["rev-parse", "--symbolic-full-name", "@{push}"])?.trim();
  const [, name, branch] = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(ref ?? "") ?? [];
  if (!name || (remote !== undefined && remote !== name)) return null;
  // A remote called `a/b` would make this split wrong.
  const remotes = gitOutput(dir, ["remote"])?.split("\n") ?? [];
  return remotes.includes(name) ? branch : null;
}

/** Whether the command may change which branch, or which remote branch, a bare push means. */
function mayRetarget({ steps, unclear }: Trace, command: string): boolean {
  if (unclear || /\bpr\s+checkout\b|\bGIT_\w+=/.test(command)) return true;
  return steps.some(({ text }) => {
    const [sub, ...rest] = gitArgs(text) ?? [];
    if (sub === "checkout") return !rest.includes("--");
    if (sub === "rebase") return rest.filter((a) => !/^-|[<>]|^\/dev\/null$/.test(a)).length > 1;
    return ["switch", "symbolic-ref", "config", "remote", "branch"].includes(sub);
  });
}

/** Whether a leased push that names no branch updates an ordinary one. */
function leasesCurrentBranch(rest: string[], step: Step, traced: Trace, command: string): boolean {
  const names = leasedPush(rest);
  if (!names || names.length > 1) return false;
  // `$(…)` ends the segment early, so refs may be missing from it.
  if (/[$`]|\s(?:-c|--config-env|--git-dir|--work-tree)\b/.test(step.text)) return false;
  const place = gitPlace(step.text, step.place, command);
  if (!place.known || step.inFunction || mayRetarget(traced, command)) return false;
  const branch = pushTarget(place.dir, names[0]);
  return branch !== null && isOrdinaryBranch(branch);
}

/** How to rewrite a forced push so that it needs no confirmation, or null if nothing would do. */
function pushRewrite(rest: string[], safe: (rest: string[]) => boolean): string | null {
  const hints: string[] = [];
  const leased = rest.flatMap((a) => {
    if (a === "--force") return ["--force-with-lease"];
    if (!/^-[a-zA-Z]*f[a-zA-Z]*$/.test(a)) return [a];
    const others = a.replaceAll("f", "");
    return others === "-" ? ["--force-with-lease"] : ["--force-with-lease", others];
  });
  if (leased.join(" ") !== rest.join(" "))
    hints.push("use --force-with-lease, which won't overwrite commits this clone hasn't seen");
  const named = leased.map((a) => a.replace(/\$\([^)]*\)|`[^`]*`|\$\{[^}]*\}|\$\w*/g, "x"));
  if (named.join(" ") !== leased.join(" "))
    hints.push("write each branch name out instead of using a variable or a substitution");
  return hints.length > 0 && safe(named) ? hints.join(", and ") : null;
}

/** What is wrong with a push, if anything: ask the user, or have Claude rewrite it. */
function judgePush(step: Step, rest: string[], traced: Trace, command: string): Verdict | null {
  const what = "a force or destructive git push";
  const safe = (args: string[]) =>
    deletesOrdinaryBranches(args) ||
    leasesOrdinaryBranches(args) ||
    leasesCurrentBranch(args, step, traced, command);
  if (safe(rest)) return null;
  const rewrite = pushRewrite(rest, safe);
  return rewrite
    ? { decision: "deny", reason: `This runs ${what}. Run it again, but ${rewrite}.` }
    : { decision: "ask", reason: `This runs ${what}. Confirm before it runs.` };
}

/** `git clean -n`: prints what it would delete. The value of -e/--exclude is not a flag. */
function cleanDryRun(rest: string[]): boolean {
  return rest.some(
    (a, i) =>
      (a === "--dry-run" || /^-[a-dfgi-zA-Z]*n/.test(a)) &&
      !/^(?:-[a-zA-Z]*e|--exclude)$/.test(rest[i - 1] ?? ""),
  );
}

function gitAsk(args: string[]): string | null {
  const [sub, ...rest] = args;
  const has = (...flags: string[]) => rest.some((a) => flags.includes(a));
  const shortHas = (letter: string) =>
    rest.some((a) => new RegExp(`^-[a-zA-Z]*${letter}[a-zA-Z]*$`).test(a));
  switch (sub) {
    case "push":
      return has(
        "--force",
        "--force-with-lease",
        "--force-if-includes",
        "--mirror",
        "--delete",
        "--prune",
      ) ||
        shortHas("f") ||
        shortHas("d") ||
        rest.some((a) => a.startsWith("--force-with-lease=") || /^\+./.test(a) || /^:./.test(a))
        ? "a force or destructive git push"
        : null;
    case "reset":
      // --keep refuses to run rather than lose local changes.
      return has("--hard", "--merge") ? "git reset that discards uncommitted changes" : null;
    case "clean":
      if (cleanDryRun(rest)) return null;
      return shortHas("f") || has("--force") ? "git clean that deletes untracked files" : null;
    case "checkout": {
      const dashdash = rest.indexOf("--");
      if (dashdash >= 0 && dashdash < rest.length - 1)
        return "git checkout of paths, which discards their changes";
      if (rest.includes(".") || has("-f", "--force"))
        return "git checkout that discards working-tree changes";
      return null;
    }
    case "restore":
      if (has("--staged", "-S") && !has("--worktree", "-W")) return null;
      return rest.some((a) => !a.startsWith("-"))
        ? "git restore, which discards working-tree changes"
        : null;
    case "stash":
      return rest[0] === "drop" || rest[0] === "clear" ? `git stash ${rest[0]}` : null;
    case "branch":
      return (has("-D") || (has("-d", "--delete") && has("-f", "--force"))) &&
        rest.some((a) => PROTECTED_BRANCH.test(a))
        ? "force-deleting a main or release branch"
        : null;
    default:
      return null;
  }
}

/**
 * True when a reset, checkout or restore that would discard uncommitted work has none to
 * discard. Any doubt (shell expansion, another git dir, git failing) counts as false.
 */
function nothingToLose(segment: string, args: string[], dir: string): boolean {
  const [sub, ...rest] = args;
  let paths: string[];
  if (sub === "reset") paths = [];
  else if (sub === "checkout") {
    const dashdash = rest.indexOf("--");
    if (dashdash >= 0) paths = rest.slice(dashdash + 1);
    else paths = rest.includes(".") ? ["."] : [];
  } else if (sub === "restore") {
    paths = rest.filter((a) => !a.startsWith("-"));
    if (paths.length === 0) return false;
  } else return false;
  if (/[$`*?{}]|--git-dir|--work-tree|GIT_/.test(segment)) return false;
  // Untracked files survive a reset; a checkout from another commit can overwrite them.
  const untracked = sub === "reset" ? "no" : "normal";
  try {
    const status = execFileSync(
      "git",
      // prettier-ignore
      ["--no-optional-locks", "-C", dir, "status", "--porcelain", `--untracked-files=${untracked}`, "--", ...paths],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 },
    );
    return status.trim() === "";
  } catch {
    return false;
  }
}

/** `git stash list … | grep <message> | cut …`, giving the entry with that message. */
const STASH_LOOKUP = String.raw`git\s+stash\s+list\b[^|()]*\|\s*(?:grep|rg)\s+(?:-[Fwe]+\s+)*(?:"([^"]*)"|'([^']*)'|([^\s"'|()]+))\s*(?:\|\s*(?:cut|head)\b[^|()]*)*`;
const STASH_DROP = String.raw`git\s+stash\s+drop\s+(?:(?:-q|--quiet)\s+)?`;

/** A message specific enough to pick out one stash, unlike git's own `WIP on main: …`. */
const isStashMessage = (text: string) =>
  /^\w[\w./: -]{5,}$/.test(text) && !/^(?:WIP|On)\b/i.test(text);

/**
 * Whether the command shows that it drops the stash it means to: one looked up by its message, or
 * one whose SHA it has just checked. Stashes are shared between worktrees, so `stash@{0}` may be
 * another agent's. "unquoted" is a lookup that drops the top stash if it finds nothing.
 */
function stashIdentified(step: Step, traced: Trace, source: string): "yes" | "no" | "unquoted" {
  const command = splitScripts(source).shell; // a loop in a Python script is not a shell loop
  const repeats = /\b(?:for|while|until|xargs)\b/.test(command);
  if (step.inFunction || traced.unclear || repeats) return "no";
  // A second drop would act on entries that have moved up.
  if (command.match(/\bstash\s+(?:drop|pop|clear)\b/g)?.length !== 1) return "no";

  const checked = new RegExp(
    String.raw`(?:\[\[?|\btest)\s+"?\$\(\s*git\s+rev-parse\s+(["']?)(stash@\{\d+\})\1\s*\)"?\s+==?\s+(["']?)(?:[0-9a-f]{40}|[0-9a-f]{64})\3(?:\s+\]\]?)?\s*&&\s*${STASH_DROP}(["']?)\2\4(?=\s*(?:$|[;&|)\n]))`,
  );
  if (checked.test(command)) return "yes";

  const found = (m: RegExpExecArray | null, from: number) =>
    m !== null && isStashMessage(m.slice(from, from + 3).find((g) => g !== undefined) ?? "");
  const inline = new RegExp(String.raw`${STASH_DROP}("?)\$\(\s*${STASH_LOOKUP}\)\1`).exec(command);
  if (found(inline, 2)) return inline![1] ? "yes" : "unquoted";

  const drop = new RegExp(
    String.raw`${STASH_DROP}("?)\$(?:\{(\w+)\}|(\w+))\1(?=\s*(?:$|[;&|)\n]))`,
  ).exec(command);
  const name = drop?.[2] ?? drop?.[3];
  if (!drop || !name) return "no";
  if (command.match(new RegExp(String.raw`(?<![\w$])${name}\+?=`, "g"))?.length !== 1) return "no";
  const lookup = new RegExp(
    String.raw`(?<![\w$])${name}="?\$\(\s*${STASH_LOOKUP}\)"?(?=\s*(?:$|[;&|)\n]))`,
  ).exec(command);
  if (!found(lookup, 1) || lookup!.index > drop.index) return "no";
  // The entry may have moved, or belong to another repository, by the time it is dropped.
  const between = command.slice(lookup!.index + lookup![0].length, drop.index);
  if (/\bgit\s+stash\s*(?:push|save|store|-|$|[;&|\n])|\b(?:cd|pushd|popd)\b/.test(between))
    return "no";
  return drop[1] ? "yes" : "unquoted";
}

/** Subcommands that only discard work in the checkout they run in (stashes are shared). */
const CHECKOUT_DISCARDS = new Set(["reset", "checkout", "restore", "clean"]);
const DISPOSABLE_ROOT =
  /\/\.t3\/worktrees\/[^/]+\/[^/]|\/\.(?:claude\/)?worktrees\/[^/]|\/\.tmp\/[^/]|^(?:\/private)?\/(?:var\/)?tmp\/[^/]/;

/** The closest ancestor of `dir`, or `dir` itself, that holds a .git. */
function gitRoot(dir: string): string | null {
  for (let root = realPath(dir); ; root = dirname(root)) {
    // realPath again: `dir` may not exist yet, below a link to another checkout.
    if (existsSync(join(root, ".git"))) return realPath(root);
    if (root === dirname(root)) return null;
  }
}

/**
 * Whether `dir` belongs to a throwaway checkout: a worktree, or a clone in .tmp/ or /tmp. The
 * enclosing git root decides, since a plain folder in `.tmp/` is still the main checkout.
 */
export function isDisposable(dir: string): boolean {
  return DISPOSABLE_ROOT.test(gitRoot(dir) ?? realPath(dir));
}

// ---------------------------------------------------------------------------
// Following a command through its directories
// ---------------------------------------------------------------------------

interface Place {
  dir: string;
  /** False when the directory depends on something the command text doesn't show. */
  known: boolean;
}

/** Whether `name` only takes plain relative names, as in `for name in a b/c`. */
function loopsOverNames(name: string, command: string): boolean {
  const loop = new RegExp(String.raw`\bfor\s+${name}\s+in\s+([^\n;]*)`, "g");
  const lists = [...command.matchAll(loop)].map((m) => m[1].trim().split(/\s+/));
  const assigned = new RegExp(String.raw`(?<![\w$])${name}\+?=`).test(command);
  return (
    !assigned &&
    lists.length > 0 &&
    lists.flat().every((item) => /^\w[\w./-]*$/.test(item) && !item.includes(".."))
  );
}

/**
 * The place `cd path` leads to. An unresolved part below a literal folder (`/repo/.tmp/$t`) is
 * fine, since the folder decides the checkout. One that starts the path, or may climb out with
 * `..`, makes the place unknown.
 */
function enter(path: string, from: Place, command: string): Place {
  const place = {
    dir: expandPath(path, from.dir),
    known: from.known || isAbsolute(path) || /^~(?=\/|$)/.test(path),
  };
  const open = path.search(/[$`*?{[]/);
  if (open < 0) return place;
  const rest = path.slice(path.lastIndexOf("/", open) + 1);
  const names = [...rest.matchAll(/\$\{?([A-Za-z_]\w*)/g)].map((m) => m[1]);
  const climbs = names.some((name) =>
    new RegExp(String.raw`(?<![\w$])${name}(?:=|\s+in\s)[^\n;]*\.\.`).test(command),
  );
  const startsOpen =
    rest === path && /^[$`]/.test(path) && !(names[0] && loopsOverNames(names[0], command));
  if (rest.includes("..") || climbs || startsOpen) place.known = false;
  return place;
}

function expandVariables(text: string, vars: Map<string, string>): string {
  return text.replace(
    /\$(?:\{(\w+)\}|(\w+))/g,
    (whole, braced, bare) => vars.get(braced ?? bare) ?? whole,
  );
}

/** `X=/path` or `export X=/path Y=z`: the literal values, unless the command sets X otherwise. */
function assignments(segment: string, command: string): [string, string][] {
  const all = words(segment);
  const sets = (all[0] === "export" ? all.slice(1) : all).map((w) =>
    /^([A-Za-z_]\w*)=(.*)$/s.exec(w),
  );
  if (!sets.every((m) => m !== null)) return []; // `X=1 cmd` sets X for cmd only
  // Single-quoted text belongs to another program, unless the shell runs it later.
  const shell = /\b(?:eval|trap)\b/.test(command) ? command : command.replace(/'[^']*'/g, "''");
  return sets
    .filter(([, name, value]) => {
      const values = [
        ...shell.matchAll(new RegExp(String.raw`(?<![\w$])${name}(\+?=[^\s;&|)]*)`, "g")),
      ].map((m) => m[1]);
      const rebound = new RegExp(
        String.raw`\b(?:for|read|select|unset|mapfile|getopts)\b[^\n;|&]*\b${name}\b`,
      );
      return (
        /^[\w./~$@+-]+$/.test(value) &&
        new Set(values).size <= 1 &&
        !values[0]?.startsWith("+") &&
        !rebound.test(shell)
      );
    })
    .map(([, name, value]) => [name, value]);
}

interface Step {
  segment: string;
  /** The segment with the variables the command itself sets filled in. */
  text: string;
  place: Place;
  /** In a function body, which runs wherever the function is called. */
  inFunction: boolean;
}

interface Trace {
  steps: Step[];
  /** The order of `cd`s is unclear, so a command may run in any of the `entered` places. */
  unclear: boolean;
  entered: Place[];
}

interface Block {
  kind: "function" | "group" | "loop" | "if";
  /** How many subshells deep it opened. */
  level: number;
}

const BLOCK_STARTS = new Map<string, Block["kind"]>([
  ["{", "group"],
  ["do", "loop"],
  ["if", "if"],
]);
/** The word that ends a block, with the kinds it can end. */
const BLOCK_ENDS = new Map<string, Block["kind"][]>([
  ["}", ["function", "group"]],
  ["done", ["loop"]],
  ["fi", ["if"]],
]);
/** Stands in for `name() {`, see FUNCTION. */
const FUNCTION_BODY = "{ function_body";

/** Open or close a block if `segment` starts with one of its words. */
function trackBlocks(blocks: Block[], segment: string, level: number): void {
  const word = words(segment)[0] ?? "";
  const kind = segment === FUNCTION_BODY ? "function" : BLOCK_STARTS.get(word);
  if (kind) {
    blocks.push({ kind, level });
    return;
  }
  const open = blocks.at(-1);
  if (open && BLOCK_ENDS.get(word)?.includes(open.kind)) blocks.pop();
}

/** The variables `segment` can use: those set so far and the ones that follow the directory. */
function variablesAt(place: Place, vars: Map<string, string>, segment: string) {
  const all = new Map(vars);
  if (!place.known) return all;
  all.set("PWD", place.dir);
  const root = segment.includes("$GIT_TOPLEVEL") ? gitRoot(place.dir) : null;
  if (root) all.set("GIT_TOPLEVEL", root);
  return all;
}

/** Where one shell or subshell is. */
interface Shell {
  here: Place;
  /** For `cd -`. */
  last: Place;
  /** It moved in an && list whose earlier commands may fail, so the `cd` may not have run. */
  maybe: boolean;
}

const TOPLEVEL = /\$\(\s*git\s+rev-parse\s+--show-toplevel\s*(?:2>\s*\/dev\/null\s*)?\)/g;
const FUNCTION = /(?:\bfunction\s+[\w-]+\s*(?:\(\s*\)\s*)?|[\w-]+\s*\(\s*\)\s*)\{/g;

/**
 * Every segment of `command` with the directory it runs in. Subshells keep their `cd` to
 * themselves. A `cd` that may not happen, or that a loop or function repeats, makes the rest
 * unclear.
 */
function trace(command: string, cwd: string): Trace {
  const out: Trace = { steps: [], unclear: false, entered: [] };
  const vars = new Map([["HOME", HOME]]);
  walk(splitScripts(command).shell, { dir: cwd, known: true }, 0);
  return out;

  function walk(source: string, start: Place, depth: number): void {
    const text = source.replace(TOPLEVEL, "$GIT_TOPLEVEL").replace(FUNCTION, `${FUNCTION_BODY};`);
    if (depth === 0) out.entered.push(start);
    if (/\bpopd\b|(?:^|[\s;])case\s[^\n]*\sin\b|\|\|\s*(?:\{\s*)?(?:cd|pushd)\s/.test(text))
      out.unclear = true;
    const shells = new Map<string, Shell>();
    const shellFor = (scope: number[]): Shell => {
      const key = scope.join();
      let shell = shells.get(key);
      if (!shell) {
        const parent = scope.length > 0 ? shellFor(scope.slice(0, -1)).here : start;
        shell = { here: parent, last: parent, maybe: false };
        shells.set(key, shell);
      }
      return shell;
    };
    const blocks: Block[] = [];
    let functions = false; // a function was defined, and may run after any later `cd`
    let afterCd = true; // every command so far in this && list was a `cd`

    for (const { segments: parts, scope, joiner } of scopedPipelines(text)) {
      const shell = shellFor(scope);
      if (joiner !== "&&") {
        for (let n = 0; n <= scope.length; n++) {
          const outer = shellFor(scope.slice(0, n));
          if (outer.maybe) out.unclear = true;
          outer.maybe = false;
        }
        afterCd = true;
      }
      for (const segment of parts) {
        const level = scope.length;
        trackBlocks(blocks, segment, level);
        functions ||= segment === FUNCTION_BODY;

        const { here } = shell;
        const known = variablesAt(here, vars, segment);
        const filled = expandVariables(segment, known);
        for (const [name, value] of assignments(segment, text))
          vars.set(name, expandVariables(value, known));

        const argv = commandWords(filled);
        if (argv[0] !== "cd" && argv[0] !== "pushd") {
          if (argv.length > 0) afterCd = false;
          const inFunction = blocks.some((b) => b.kind === "function");
          out.steps.push({ segment, text: filled, place: here, inFunction });
          if (depth <= 4) for (const inner of nestedCommands(segment)) walk(inner, here, depth + 1);
          continue;
        }
        if (parts.length > 1) continue; // in a pipeline, `cd` runs in a subshell
        // A bare `cd` goes home; `cd -` goes back.
        const to = argv.slice(1).find((a) => a === "-" || !a.startsWith("-"));
        const next =
          to === "-" ? shell.last : enter(to ?? (argv[0] === "cd" ? HOME : "$"), here, text);
        const repeats = blocks.some((b) => b.kind !== "group" && b.level === level);
        if (repeats) out.unclear = true;
        const certain = afterCd && !repeats && level === 0 && depth === 0;
        if (certain && !functions && !out.unclear) out.entered = [];
        if (!afterCd) shell.maybe = true;
        out.entered.push(next);
        shell.last = here;
        shell.here = next;
      }
    }
    if (depth <= 4)
      for (const inner of backtickBodies(text)) walk(inner, shellFor([]).here, depth + 1);
  }
}

/** Whether a git command that discards work may run, must be confirmed, or can't be judged. */
function judgeDiscard(
  step: Step,
  args: string[],
  { unclear, entered }: Trace,
  command: string,
  disposable: (dir: string) => boolean,
): "allow" | "ask" | "unknown" {
  const place = gitPlace(step.text, step.place, command);
  const stashed = /\bstash\s+(?:pop|apply)\b/.test(command); // git status may be out of date
  const otherDir = /--git-dir|--work-tree|\bGIT_\w+=/.test(command);
  const anywhere = unclear || step.inFunction;
  if (CHECKOUT_DISCARDS.has(args[0]) && !otherDir) {
    const places = anywhere
      ? [place, ...entered.map((from) => gitPlace(step.text, from, command))]
      : [place];
    const own = !place.known || disposable(place.dir);
    if (own && places.some((p) => !p.known)) return "unknown";
    if (places.every((p) => disposable(p.dir))) return "allow";
  }
  return !anywhere &&
    !stashed &&
    !otherDir &&
    place.known &&
    nothingToLose(step.text, args, place.dir)
    ? "allow"
    : "ask";
}

// ---------------------------------------------------------------------------
// Commit-time secret scan
// ---------------------------------------------------------------------------

const MAX_DIFF_BYTES = 20 * 1024 * 1024;

/** What git prints, or null if it fails. */
function gitOutput(dir: string, args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 4000,
      maxBuffer: MAX_DIFF_BYTES,
    });
  } catch {
    return null;
  }
}

/** Added lines of a unified diff, grouped by file. */
export function addedLines(diff: string): Map<string, string[]> {
  const files = new Map<string, string[]>();
  let current = "";
  let inHeader = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      inHeader = true;
      current = line.replace(/^diff --git a\/.* b\//, "");
    } else if (inHeader && line.startsWith("+++ ")) {
      const path = line.slice(4).replace(/^b\//, "");
      if (path !== "/dev/null") current = path;
    } else if (line.startsWith("@@")) {
      inHeader = false;
    } else if (!inHeader && line.startsWith("+")) {
      const list = files.get(current) ?? [];
      list.push(line.slice(1));
      files.set(current, list);
    }
  }
  return files;
}

/** Settings files, where a readable passphrase may be the real one; code and docs hold fixtures. */
const CONFIG_FILE =
  /(?:^|\/)\.env(?:\.|$)|\.(?:env|ya?ml|toml|json|ini|conf|cfg|properties|tfvars)$/i;

/** Files that hold bare `NAME=value` settings, where a hash-like value may be a key. */
const ENV_FILE = /(?:^|\/)\.env(?:\.|$)|\.(?:env|ini|conf|cfg|properties|tfvars)$/i;

/** A 64-hex value assigned to a name such as `master_key` or `authToken`. */
const HEX_KEY =
  /(?:key|token|password|passwd|salt)\d*["']?\s*(?::[\s\w&[\]]{0,20})?[:=]\s*["'`]?(?:0x)?[0-9a-f]{64}\b/i;

const TEST_FILE =
  /(?:^|\/)(?:tests?|__tests__|testdata|fixtures?|__snapshots__)\/|[._-](?:test|spec)\.\w+$/i;

export function commitSecrets(added: Map<string, string[]>): Verdict | null {
  const hits: string[] = [];
  let high = false;
  for (const [file, lines] of added) {
    const config = CONFIG_FILE.test(file);
    const text = lines.join("\n");
    // warnOnly marks 64-hex values with no private-key wording nearby. They are hashes, unless
    // the file or the name they are given suggests a key; test code names hashes freely.
    const mayBeKey =
      ENV_FILE.test(file) || (HEX_KEY.test(text) && (config || !TEST_FILE.test(file)));
    const findings = findSecrets(text, "commit", config).filter((f) => !f.warnOnly || mayBeKey);
    if (findings.length === 0) continue;
    high ||= findings.some((f) => f.confidence === "high");
    hits.push(`${file}:\n${formatFindings(findings).replace(/^/gm, "  ")}`);
    if (hits.length >= 10) break;
  }
  if (hits.length === 0) return null;
  const reason = [
    "The changes being committed look like they contain credentials:",
    ...hits,
    high
      ? "Do not commit this. Remove the secret, move it to an env var or secret store, and tell the user so they can rotate it. If it is a known false positive, ask the user to commit it themselves."
      : "Approve only if these are test fixtures or other non-secrets.",
  ].join("\n");
  return { decision: high ? "deny" : "ask", reason };
}

function commitScan(segment: string, dir: string): Verdict | null {
  const args = gitArgs(segment);
  if (!args || args[0] !== "commit") return null;
  const options = ["--no-color", "--no-ext-diff", "--unified=0"];
  const staged = gitOutput(dir, ["diff", "--cached", ...options]) ?? "";
  // -a / --all commit tracked modifications that are not staged yet.
  const all = args.slice(1).some((a) => a === "--all" || /^-[a-zA-Z]*a[a-zA-Z]*$/.test(a));
  const unstaged = all ? (gitOutput(dir, ["diff", ...options]) ?? "") : "";
  const added = addedLines(`${staged}\n${unstaged}`);
  const verdict = commitSecrets(added);
  if (!verdict || gitOutput(dir, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]) === null)
    return verdict;

  // A merge stages everything the other side has. Judge only what is new to both.
  const other = gitOutput(dir, ["diff", "--cached", ...options, "MERGE_HEAD"]);
  if (other === null) return verdict;
  const newToOther = addedLines(`${other}\n${unstaged}`);
  const merged = [...added].map(([file, lines]): [string, string[]] => {
    const fresh = new Set(newToOther.get(file));
    return [file, lines.filter((line) => fresh.has(line))];
  });
  return commitSecrets(new Map(merged));
}

// ---------------------------------------------------------------------------
// Disk tools
// ---------------------------------------------------------------------------

const DISK_WRITE = "Refusing a disk write or filesystem format.";

/** Formatting, partitioning and dd to a device are denied; an output that can't be read asks. */
function judgeDisk(text: string, dir: string): Verdict | null {
  const [program, ...args] = programWords(text);
  const cmd = baseName(program ?? "");
  const deny: Verdict = { decision: "deny", reason: DISK_WRITE };
  const ask: Verdict = {
    decision: "ask",
    reason: `Check the input and output before running ${cmd}.`,
  };
  if (/^mkfs(?:\..+)?$/.test(cmd)) return deny;
  if (cmd === "fdisk") {
    const lists = args.some((a) => ["-l", "--list", "-x", "--list-details"].includes(a));
    return !lists && args.some((a) => a.startsWith("/dev/")) ? deny : ask;
  }
  if (cmd !== "dd") return null;
  const outputs = args.filter((a) => a.startsWith("of=")).map((a) => a.slice(3));
  if (outputs.some((path) => expandPath(path, dir).startsWith("/dev/"))) return deny;
  // Only a plain variable in an operand that isn't the output is harmless: `$(…)` ends the
  // segment early, and a bare `$X` or xargs may add an output.
  const operand = /^(?:if|[io]?bs|cbs|count|skip|seek|conv|iflag|oflag|status)=/;
  const unread = args.some((a) => (/[$`]/.test(a) && !operand.test(a)) || /\$$|`/.test(a));
  const redirects = [...text.matchAll(/>[>|]?\s*(?!&)(["']?)([^\s"'&;>]+)\1/g)].map((m) => m[2]);
  const toDevice = redirects.some(
    (path) => /[$`]/.test(path) || /^\/dev\/(?!null$|stdout$|stderr$)/.test(path),
  );
  return unread || toDevice || /\bxargs\b/.test(text) ? ask : null;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/** The strongest verdict for a Bash command, or null to stay out of the way. */
export function evaluateCommand(
  rawCommand: string,
  cwd: string,
  disposable = isDisposable,
): Verdict | null {
  const command = scrubInert(rawCommand);
  const groups = pipelines(command);
  const all = groups.flat();
  const denies: string[] = [];
  const asks: string[] = [];
  const add = (verdict: Verdict | null) => {
    if (verdict) (verdict.decision === "deny" ? denies : asks).push(verdict.reason);
  };

  if (PIPE_TO_SHELL.some((re, n) => re.test(command) && (n > 0 || runsDownloader(groups)))) {
    denies.push(
      "Piping or substituting a download straight into a shell or interpreter. Download to a file, show it to the user, and let them run it.",
    );
  }
  if (all.some(agentBypass)) {
    denies.push(
      "Starting a coding agent with permission checks or hooks disabled is not allowed from inside a session.",
    );
  }
  const host = exfilHost(command, groups);
  if (host) {
    denies.push(
      `The command contacts ${host}, a request-capture service commonly used for data exfiltration.`,
    );
  }

  let commitVerdict: Verdict | null = null;
  const { shell, scripts } = splitScripts(command);
  const secrets = [
    ...pipelines(shell).flat().map(secretPathViolation),
    ...scripts.map(scriptReadsSecret),
  ].filter((s) => s !== null);
  for (const secret of new Set(secrets)) {
    const names =
      secret === ENV_LABEL ? " To list only the names, use `cut -s -d= -f1 <file>`." : "";
    denies.push(
      `The command reads ${secret}. Don't read or move credentials; ask the user if this is really needed.${names}`,
    );
  }

  const traced = trace(command, cwd);
  for (const step of traced.steps) {
    const { segment, text, place } = step;
    add(judgeDisk(text, place.dir));
    const rm = rmViolation(segment, place.dir);
    if (rm) denies.push(`Refusing a catastrophic delete: ${rm}. Delete specific paths instead.`);
    const args = gitArgs(text);
    const ask = args && gitAsk(args);
    if (ask && args[0] === "push") {
      add(judgePush(step, args.slice(1), traced, command));
    } else if (ask) {
      const stash = args[0] === "stash" ? stashIdentified(step, traced, command) : "no";
      const verdict =
        stash === "yes" ? "allow" : judgeDiscard(step, args, traced, command, disposable);
      if (stash === "unquoted")
        denies.push(
          'Without quotes, this git stash drop removes the newest stash, which may be another agent\'s, when no message matches. Put the stash name in double quotes and run it again, e.g. `git stash drop "$ref"`.',
        );
      else if (verdict === "unknown")
        denies.push(
          `Can't tell which checkout this would run ${ask} in, because the directory comes from a variable or a substitution. Run it again with the full path written out, e.g. \`git -C /full/path ${args[0]} …\`.`,
        );
      else if (verdict === "ask") asks.push(`This runs ${ask}. Confirm before it runs.`);
    }
    commitVerdict ??= commitScan(segment, gitPlace(text, place, command).dir);
  }
  add(commitVerdict);

  const unique = (list: string[]) => [...new Set(list)].join("\n");
  if (denies.length > 0) return { decision: "deny", reason: `bash-guard: ${unique(denies)}` };
  if (asks.length > 0) return { decision: "ask", reason: `bash-guard: ${unique(asks)}` };
  return null;
}

/** Routine but irreversible commands the user confirms outside auto mode. */
const CONFIRM_COMMANDS = new Set(["rm", "rmdir", "shred", "unlink", "chmod", "chown"]);

/** The CONFIRM_COMMANDS a Bash command runs, in order of first use. */
export function confirmCommands(rawCommand: string): string[] {
  const found = new Set<string>();
  for (const segment of pipelines(scrubInert(rawCommand)).flat()) {
    const cmd = baseName(commandWords(segment)[0] ?? "");
    if (CONFIRM_COMMANDS.has(cmd)) found.add(cmd);
  }
  return [...found];
}

/**
 * evaluateCommand, plus an ask for CONFIRM_COMMANDS. Auto mode skips that ask rather than
 * turn it into a warning on every rm: its classifier already reviews each command.
 */
export function evaluate(
  event: HookEvent,
  t3ThreadId = process.env.T3CODE_THREAD_ID,
): Verdict | null {
  if (event.tool_name !== "Bash") return null;
  const input = isRecord(event.tool_input) ? event.tool_input : {};
  if (typeof input.command !== "string" || input.command.trim() === "") return null;
  const cwd = typeof event.cwd === "string" && event.cwd !== "" ? event.cwd : process.cwd();
  const verdict = evaluateCommand(input.command, resolve(cwd));
  if (verdict?.decision === "deny" || WARN_ONLY_MODES.has(String(event.permission_mode)))
    return verdict;
  // Keep independent guard decisions intact, including dangerous deletion and Git checks.
  const t3FullAccess = t3ThreadId && event.permission_mode === "bypassPermissions";
  const confirm = confirmCommands(input.command).filter(
    (name) => !t3FullAccess || !["rm", "rmdir", "unlink", "chmod"].includes(name),
  );
  if (confirm.length === 0) return verdict;
  const ask = `This runs ${confirm.join(", ")}, which can't be undone. Confirm before it runs.`;
  return {
    decision: "ask",
    reason: verdict ? `${verdict.reason}\n${ask}` : `bash-guard: ${ask}`,
  };
}

/** The verdict as hook output, for pretool-guard. */
export function hookOutput(event: HookEvent): HookOutput | null {
  const verdict = evaluate(event);
  return verdict ? preToolUse(verdict.decision, verdict.reason) : null;
}

if (import.meta.main) await runHook("bash-guard", "minimal", hookOutput);
