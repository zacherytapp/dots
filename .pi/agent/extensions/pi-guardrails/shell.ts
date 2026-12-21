import { basename, resolve } from "node:path";
import {
  evaluate,
  pipelines,
  programWords,
  scrubInert,
} from "../../../../.claude/hooks/bash-guard.ts";
import { findBypass } from "../../../../.claude/hooks/git-guard.ts";
import { policies } from "./config.ts";
import { sensitivePath } from "./resources.ts";

function credentialCommand(cmd: string, args: string[]) {
  const [verb, object] = args.filter((a) => !a.startsWith("-"));
  return (
    cmd === "with-secrets" ||
    (cmd === "opencode" && verb === "auth" && object === "export") ||
    (cmd === "systemd-creds" && verb === "decrypt") ||
    (cmd === "op" &&
      (["read", "inject", "run"].includes(verb) || (verb === "item" && object === "get"))) ||
    (cmd === "gh" && verb === "auth" && object === "token") ||
    (cmd === "git" && verb === "credential" && object === "fill")
  );
}

export function shellCheck(command: string, cwd: string) {
  let dir = cwd;
  for (const segment of pipelines(scrubInert(command)).flat()) {
    if (policies.gitHooks && findBypass(segment))
      return {
        decision: "deny",
        reason:
          "Fix the failing Git hook instead of skipping it. Run the failing check, fix the code and retry.",
      };
    const [program, ...args] = programWords(segment);
    if (!program) continue;
    const cmd = basename(program);
    if (
      policies.shell &&
      ["pi", "pi-coding-agent"].includes(cmd) &&
      args.some((a) => a === "--no-extensions" || a === "-ne")
    )
      return { decision: "deny", reason: "Do not launch Pi without extensions." };
    if (!policies.resources) continue;
    if (credentialCommand(cmd, args))
      return { decision: "deny", reason: "Blocked credential access." };
    if (cmd === "cd" || cmd === "pushd") dir = resolve(dir, args[0] ?? ".");
    if (["echo", "printf"].includes(cmd) && !/[<>]/.test(segment)) continue;
    for (const [i, arg] of args.entries()) {
      if (i === 0 && /^(?:rg|[ef]?grep)$/.test(cmd) && !arg.startsWith("-") && !/[<>]/.test(arg))
        continue;
      const path = arg.replace(/^(?:[^=]*=|.*[<>]+)/, "");
      // SSH uses identity files for authentication; copying the file is different.
      if (
        /\.ssh\/id_/.test(path) &&
        (["ssh-keygen", "ssh-add"].includes(cmd) ||
          (["ssh", "scp", "sftp"].includes(cmd) &&
            (args[i - 1] === "-i" || /^IdentityFile=/i.test(arg))))
      )
        continue;
      if (
        path &&
        !path.startsWith("-") &&
        !/[\n\0]/.test(path) &&
        path.length < 4096 &&
        sensitivePath(path, dir)
      )
        return { decision: "deny", reason: "Protected credential file." };
    }
  }
  if (policies.shell) return evaluate({ tool_name: "Bash", tool_input: { command }, cwd });
  return null;
}
