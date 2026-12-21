import { lstatSync } from "node:fs";
import type { Context } from "../lib/context.ts";
import type { PackageManager } from "../lib/pkg.ts";
import { step, type Step } from "../lib/steps.ts";
import {
  isOpencodeV2,
  installClaude,
  installHerdr,
  installCodex,
  installOpencode,
  installPlannotator,
} from "../steps/agents.ts";
import { installHerdrCli } from "../steps/herdr.ts";
import { standalone } from "../steps/standalone.ts";
import { installNodeRuntime } from "../steps/toolchains.ts";
import { verifyHerdr } from "../verify/common.ts";
import type { Distro } from "./types.ts";

// Without Stow, expose nvm and pnpm commands on the stock login PATH.
export function exposeCommands({ user }: Context, ...commands: string[]) {
  user.mkdir(user.path(".local/bin"));
  for (const cmd of commands) {
    const link = user.path(".local/bin", cmd);
    if (lstatSync(link, { throwIfNoEntry: false })) continue;
    const target = user.which(cmd);
    if (!target) throw new Error(cmd + " was not installed");
    if (target.startsWith(user.home + "/")) user.run("ln", ["-s", target, link]);
  }
}

export function applications(pkg: PackageManager, optional: Step[]): Distro {
  return {
    pkg,
    plan: () => ({
      defaults: [
        step("node", "Node and pnpm", (ctx) => {
          pkg.install(
            [
              "curl",
              "ca-certificates",
              "git",
              "unzip",
              ...(pkg.name === "dnf" ? ["xz", "libatomic", "openssl"] : ["xz-utils", "libatomic1"]),
            ],
            "required",
          );
          installNodeRuntime(ctx);
          exposeCommands(ctx, "node", "npm", "npx", "pnpm");
        }),
        step("herdr", "Herdr TUI, Core and Claude integration", installHerdrCli),
        step("claude", "Claude Code and statusline", installClaude),
        step("agents", "Plannotator, OpenCode and Codex CLIs only", (ctx) => {
          installPlannotator(ctx);
          installOpencode(ctx);
          installCodex(ctx);
          exposeCommands(ctx, "opencode", "codex");
        }),
      ],
      optional: [
        ...standalone,
        step("herdr-app", "Herdr including the graphical app and launcher", installHerdr),
        ...optional,
      ],
    }),
    verify(ctx, v) {
      verifyHerdr(ctx, v, false);
      for (const cmd of ["node", "pnpm", "claude", "plannotator", "codex"])
        v.runs(cmd + " runs", cmd, ["--version"]);
      v.check("opencode is v2", () => isOpencodeV2(ctx.user.output("opencode", ["--version"])));
      v.runs("Claude statusline executable", "test", [
        "-x",
        ctx.user.path(".claude/statusline/statusline.sh"),
      ]);
    },
  };
}
