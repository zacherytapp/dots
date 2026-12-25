import { execFileSync } from "node:child_process";
import { globSync, readFileSync, statSync } from "node:fs";

export function checkShell(files: string[]): void {
  const lint: string[] = [];
  for (const path of files) {
    // -n parses only the first filename. Remaining arguments become positional parameters.
    if (/\.zsh(?:rc|env)?$/.test(path)) {
      execFileSync("zsh", ["-fn", path], { stdio: "inherit" });
      continue;
    }
    const header = readFileSync(path, "utf8").split("\n", 1)[0]!;
    const shell = header.match(/^#!(?:\/usr\/bin\/env |\/bin\/)(bash|sh|zsh)\b/)?.[1];
    if (!shell && path.startsWith(".local/bin/") && !path.endsWith(".sh")) continue;
    const interpreter =
      shell ?? (path === ".profile" || path === ".config/uwsm/env" ? "sh" : "bash");
    execFileSync(interpreter, [interpreter === "zsh" ? "-fn" : "-n", path], { stdio: "inherit" });
    if (interpreter !== "zsh" && (shell || path.endsWith(".sh"))) lint.push(path);
  }
  if (lint.length) execFileSync("shellcheck", ["-x", ...lint], { stdio: "inherit" });
}

if (import.meta.main) {
  const patterns =
    process.argv[2] === "install"
      ? [".local/bin/config/*.sh", ".local/bin/config/test/*.sh"]
      : [
          ".bash_profile",
          ".bashrc",
          ".profile",
          ".zshenv",
          ".zshrc",
          ".p10k.zsh",
          ".config/zsh/*.zsh",
          ".config/uwsm/env",
          ".config/{herdr,herdr-app,hypr}/scripts/*.sh",
          ".agents/skills/**/*.sh",
          ".local/bin/*",
          ".config/agents/bin/claude",
        ];
  checkShell(globSync(patterns).filter((path) => statSync(path).isFile()));
}
