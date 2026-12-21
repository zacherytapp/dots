import assert from "node:assert/strict";
import { test } from "node:test";
import { apps, checkLauncher } from "../test/flatpak.ts";

for (const id of apps) {
  test(id + " launcher must invoke the exported application", () => {
    const header = `[Desktop Entry]\nType=Application\nX-Flatpak=${id}\n`;
    const command = `Exec=/usr/bin/flatpak run --branch=stable --command=wrapper ${id} @@u %U @@`;
    checkLauncher(id, header + command);
    assert.throws(() => checkLauncher(id, command), /export marker/);
    assert.throws(
      () => checkLauncher(id, header + command.replace(id, id + ".Other")),
      /launch command/,
    );
    assert.throws(
      () => checkLauncher(id, header + "Exec=false\n[Desktop Action New]\n" + command),
      /launch command/,
    );
  });
}
