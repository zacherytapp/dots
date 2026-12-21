import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkShell } from "../test/check-shell.ts";

test("syntax checking parses each file including extensionless wrappers", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "check-shell-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const first = join(dir, "first.sh"),
    second = join(dir, "wrapper");
  writeFileSync(first, "#!/usr/bin/env bash\nexit 1\n");
  writeFileSync(second, "#!/usr/bin/env bash\nif then\n");
  assert.throws(() => checkShell([first, second]), /bash -n .*wrapper/);
});
