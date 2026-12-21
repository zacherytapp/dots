import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cachyPackageDrift } from "./distros/arch.ts";
import { setupPath } from "./lib/context.ts";

const dir =
  process.argv[2] === "--local"
    ? join(homedir(), ".local/state/dots/pacman")
    : setupPath("cachy", "snapshots", "behemoth");
const snapshot = ["native", "aur"].flatMap((source) =>
  readFileSync(join(dir, `pkglist.${source}.txt`), "utf8")
    .split(/\s+/)
    .filter(Boolean),
);
for (const [label, packages] of Object.entries(cachyPackageDrift(snapshot))) {
  console.log(label, packages.length, packages.join(" "));
}
