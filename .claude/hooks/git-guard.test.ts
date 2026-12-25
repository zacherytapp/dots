import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { evaluate, findBypass, segments, tokenize } from "./git-guard.ts";

describe("blocks hook bypasses", () => {
  const blocked = [
    "git commit --no-verify -m 'wip'",
    "git commit -m 'wip' --no-verify",
    "git commit -n -m wip",
    "git commit -anm 'wip'",
    "git push --no-verify origin main",
    "git merge --no-verify feature",
    "git -C repo commit --no-verify -m x",
    "git -c core.hooksPath=/dev/null commit -m x",
    "git -ccore.hooksPath=/dev/null commit",
    "git --config-env=core.hooksPath=EMPTY push",
    "HUSKY=0 git commit -m x",
    "SKIP=eslint git commit -m x",
    "/usr/bin/git commit -n -m x",
    "env git push --no-verify",
    "env HUSKY=0 git commit -m x",
    "env -i git commit --no-verify -m x",
    "env GIT_X=1 git commit --no-verify -m x",
    "nice -n 5 git commit --no-verify -m x",
    "sudo -E env SKIP=lint git commit -m x",
  ];
  for (const cmd of blocked) test(cmd, () => assert.ok(findBypass(cmd), cmd));
});

describe("allows normal git", () => {
  const allowed = [
    "git commit -m 'skip with --no-verify next time'",
    "git commit -m wip -- -n",
    "git push -n origin main", // -n is --dry-run for push
    "git commit -am 'update'",
    "git log --no-verify",
    "echo 'git push --no-verify; done'",
    "HUSKY=1 git commit -m x",
    "env GIT_AUTHOR_NAME=x git commit -m x",
    "git commit -m \"$(cat <<'EOF'\nUse --no-verify sparingly\nEOF\n)\"",
  ];
  for (const cmd of allowed) test(cmd, () => assert.equal(findBypass(cmd), null, cmd));
});

describe("follows scripts the command runs", () => {
  const skip = "git commit --no-verify -qm x";
  const blocked: [string, string][] = [
    ["written, then run", `cat > .tmp/c.sh <<'EOF'\n${skip}\nEOF\nbash .tmp/c.sh "msg"`],
    ["redirect after the heredoc", `cat <<EOF >c.sh && bash c.sh\n${skip}\nEOF`],
    ["through a variable", `S=/tmp/x\ncat > $S/c.sh <<'E'\n${skip}\nE\nbash "$S/c.sh"`],
    ["made executable", `cat > c.sh <<'E'\n${skip}\nE\nchmod +x c.sh; ./c.sh`],
    ["tee", `tee c.sh <<'E' >/dev/null\n${skip}\nE\nsh -e c.sh`],
    ["sourced", `cat > c.sh <<'E'\n${skip}\nE\n. ./c.sh`],
    ["under timeout", `cat > c.sh <<'E'\n${skip}\nE\ntimeout -k 5 60 bash c.sh`],
    ["shell options", `cat > c.sh <<'E'\n${skip}\nE\nbash -o pipefail c.sh`],
    ["inside a function", `cat > c.sh <<'E'\nc() { ${skip}; }\nc\nE\nbash c.sh`],
    ["inside an if", `cat > c.sh <<'E'\nif true; then ${skip}; fi\nE\nbash c.sh`],
    ["heredoc fed to a shell", `bash -s <<'E'\n${skip}\nE`],
    ["heredoc piped to a shell", `cat <<'E' | bash\n${skip}\nE`],
    ["bash -c", `bash -lc '${skip}'`],
    ["after the heredoc on its opening line", `cat > m <<'E' && ${skip}\nhi\nE`],
  ];
  for (const [name, cmd] of blocked) test(name, () => assert.ok(findBypass(cmd), cmd));

  const allowed: [string, string][] = [
    ["a document that is only written", `cat > b.md <<'E'\n${skip}\nE\ncat b.md`],
    ["another script runs", `cat > b.md <<'E'\n${skip}\nE\nbash build.sh`],
    [
      "the document is another script's argument",
      `cat > b.md <<'E'\n${skip}\nE\nbash post.sh b.md`,
    ],
    ["a script that only talks about it", `cat > c.sh <<'E'\necho '${skip}'\nE\nbash c.sh`],
    ["a clean script", "cat > c.sh <<'E'\ngit commit -qm x\nE\nbash c.sh"],
    ["an empty heredoc", "cat > c.sh <<'E'\nE\nbash c.sh"],
  ];
  for (const [name, cmd] of allowed)
    test(`allows ${name}`, () => assert.equal(findBypass(cmd), null, cmd));
});

describe("helpers", () => {
  test("tokenize handles quotes and escapes", () => {
    assert.deepEqual(tokenize(`git commit -m "a b" 'c d' e\\ f ""`), [
      "git",
      "commit",
      "-m",
      "a b",
      "c d",
      "e f",
      "",
    ]);
  });
  test("segments split only outside quotes", () => {
    assert.deepEqual(
      segments(`a; b "c; d" && e`).map((s) => s.trim()),
      ["a", 'b "c; d"', "e"],
    );
  });
});

describe("hook output", () => {
  test("denies with a reason", () => {
    const out = evaluate({
      tool_name: "Bash",
      tool_input: { command: "git commit --no-verify -m x" },
    }) as Record<string, any>;
    assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /skips git hooks/);
  });
  test("ignores other tools", () => {
    assert.equal(
      evaluate({ tool_name: "Write", tool_input: { content: "git commit --no-verify" } }),
      null,
    );
  });
});
