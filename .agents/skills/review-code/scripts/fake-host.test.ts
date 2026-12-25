// Fakes for the PR scripts' tests: a scripted command runner and the remotes of a GitHub and a
// Forgejo repository. Named *.test.ts so stow skips it; it holds no tests.

import type { Result, Run } from "./host.ts";

export type Rule = [string, Partial<Result> | ((input?: string) => Partial<Result>)];

/** The first rule whose key prefixes `cmd args` answers; every call is recorded */
export function fake(rules: Rule[]) {
  const calls: { line: string; input?: string }[] = [];
  const exec: Run = (cmd, args, input) => {
    const line = [cmd, ...args].join(" ");
    calls.push({ line, input });
    const rule = rules.find(([key]) => line.startsWith(key));
    if (!rule) return { code: 1, stdout: "", stderr: `unexpected: ${line}` };
    const r = typeof rule[1] === "function" ? rule[1](input) : rule[1];
    return { code: 0, stdout: "", stderr: "", ...r };
  };
  return { exec, calls };
}

export const json = (value: unknown, code = 0): Partial<Result> => ({
  stdout: JSON.stringify(value),
  code,
});

export const GITHUB: Rule[] = [
  ["git remote get-url origin", { stdout: "git@github.com:me/app.git\n" }],
  ["git remote", { stdout: "origin\n" }],
  ["gh auth status", {}],
  ["git branch --show-current", { stdout: "feature\n" }],
];

export const FORGEJO: Rule[] = [
  ["git remote get-url upstream", { stdout: "ssh://git@forgejo.abyssus.me:2222/team/app.git\n" }],
  ["git remote", { stdout: "origin\nupstream\n" }],
  ["tea api user", json({ login: "zakk" })],
  ["gt-reviewer api user", json({ login: "agent_reviewer" })],
  ["git branch --show-current", { stdout: "feature\n" }],
];
