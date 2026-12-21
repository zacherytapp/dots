import { existsSync, globSync, lstatSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Context } from "../lib/context.ts";
import { note, warn } from "../lib/log.ts";
import type { User } from "../lib/user.ts";

const manifests = {
  herdr: "https://herdr.dev/latest.json",
  "herdr-core": "https://releases.herdr.dev/core/latest.json",
  "herdr-app": "https://releases.herdr.dev/app/latest.json",
};
type Tool = keyof typeof manifests;
interface Manifest {
  version: string;
  assets?: Record<string, string>;
  sha256?: Record<string, string>;
  targets?: Record<string, { url: string; sha256: string }>;
}

export function release(tool: Tool, manifest: Manifest, arch: string) {
  const target = arch === "x64" ? "linux-x86_64" : arch === "arm64" ? "linux-aarch64" : null;
  if (!target) throw new Error(`${tool}: no Linux build for ${arch}`);
  const { version } = manifest;
  const { url, sha256 } =
    tool === "herdr"
      ? { url: manifest.assets?.[target], sha256: manifest.sha256?.[target] }
      : (manifest.targets?.[target] ?? {});
  if (
    !url?.startsWith("https://") ||
    !sha256 ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    !/^\d+\.\d+\.\d+$/.test(version)
  )
    throw new Error(`${tool}: missing or invalid release for ${target}`);
  return { version, url, sha256 };
}

const curl = ["--tlsv1.2", "--proto", "=https", "--proto-redir", "=https", "-fsSL", "--retry", "3"];

export function installTool(user: User, tool: Tool, skipUpgrade: boolean) {
  const bin = user.path(".local/bin", tool);
  const found = user.which(tool);
  const result = found ? user.capture(found, ["--version"]) : null;
  const current = result?.status === 0 ? result.stdout.trim() : undefined;
  const version = current?.match(/^(?:herdr|hc|herdr-app) (\d+\.\d+\.\d+)$/)?.[1];
  if (found && found !== bin) {
    note(`using externally managed ${found}`);
    return;
  }
  if (current && skipUpgrade) return;
  const asset = release(
    tool,
    JSON.parse(user.output("curl", [...curl, manifests[tool]])),
    process.arch,
  );
  if (version && version.localeCompare(asset.version, "en", { numeric: true }) >= 0) return;
  const tmp = user.output("mktemp", ["-d", user.path(".local/bin/.herdr-XXXXXXXX")]);
  try {
    const file = join(tmp, "download");
    user.run("curl", [...curl, "-o", file, asset.url]);
    if (user.output("sha256sum", [file]).split(" ")[0] !== asset.sha256)
      throw new Error(`${tool} checksum mismatch`);
    if (tool !== "herdr") user.run("tar", ["-xzf", file, "-C", tmp]);
    const app = user.path(".local/share/herdr-app");
    const source =
      tool === "herdr" ? file : tool === "herdr-core" ? join(tmp, tool) : join(tmp, tool, tool);
    user.run("chmod", ["755", source]);
    user.output(source, ["--version"]);
    if (tool === "herdr-app") {
      user.mkdir(app);
      for (const name of ["LICENSE", "THIRD-PARTY-NOTICES", "herdr-app.svg", tool])
        user.run("mv", ["-fT", join(tmp, tool, name), join(app, name)]);
      user.run("ln", ["-sfnT", join(app, tool), bin]);
    } else user.run("mv", ["-fT", source, bin]);
  } finally {
    user.run("rm", ["-rf", tmp]);
  }
}

function desktopEntry(bin: string) {
  const escaped = bin
    .replaceAll("%", "%%")
    .replace(/["$`\\]/g, "\\$&")
    .replaceAll("\\", "\\\\");
  return `[Desktop Entry]
Type=Application
Name=Herdr
Exec="${escaped}"
Icon=herdr-app
Terminal=false
Categories=Development;
StartupWMClass=herdr-app
`;
}

function desktop(user: User) {
  const bin = user.which("herdr-app");
  if (!bin) throw new Error("herdr-app missing from PATH");
  const icon = join(dirname(realpathSync(bin)), "herdr-app.svg");
  const dest = user.path(".local/share/icons/hicolor/scalable/apps/herdr-app.svg");
  const launcher = user.path(".local/share/applications/herdr-app.desktop");
  if (existsSync(icon) && user.readFile(icon) !== user.readFile(dest))
    user.run("install", ["-Dm644", icon, dest]);
  if (!existsSync(launcher)) {
    user.mkdir(dirname(launcher));
    user.writeFile(launcher, desktopEntry(bin));
  }
}

const defaults = {
  layout: "tmux",
  "mc.agents.mode": "priority",
  "mc.forgejo.scope": "space",
  "mc.pulls.scope": "space",
  "mc.issues.scope": "all",
};

export function seedPreferences(user: User) {
  const path = user.path(".config/herdr-app/shared.json");
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return;
  const before = user.readFile(path);
  if (before === null && lstatSync(path, { throwIfNoEntry: false })) return;
  let state: unknown;
  try {
    state = JSON.parse(before ?? "{}");
  } catch {
    return warn("leaving invalid Herdr shared.json unchanged");
  }
  if (!state || typeof state !== "object" || Array.isArray(state)) return;
  if (Object.keys(defaults).every((key) => Object.hasOwn(state, key))) return;
  user.writeFile(path, JSON.stringify({ ...defaults, ...state }, null, 2) + "\n");
}

// A named step or an applications-only plan can run before Stow. Only link
// portable inputs and bundled mods, leaving existing local files alone.
function linkHerdr(user: User, repo: string, gui: boolean) {
  const root = join(repo, ".config");
  const paths = globSync(
    [
      "herdr/config.toml",
      "herdr{,-app}/scripts/*.sh",
      "herdr{,-app}/scripts/machine-users",
      "herdr-app/{settings,keys,mission-control}.json",
      "herdr-app/themes/gruvbox-material.json",
      "herdr-app/layouts/tmux.json",
      "herdr-app/mods/*/{main.js,mod.json}",
    ],
    { cwd: root },
  );
  for (const rel of paths) {
    if (!gui && rel.startsWith("herdr-app/")) continue;
    const path = user.path(".config", rel);
    if (lstatSync(path, { throwIfNoEntry: false })) continue;
    user.mkdir(dirname(path));
    user.run("ln", ["-s", join(root, rel), path]);
  }
}

export function hasClaudeHook(user: User): boolean {
  const settings = JSON.parse(user.readFile(user.path(".claude/settings.json")) ?? "{}");
  return (
    settings.hooks?.SessionStart?.some((group: { hooks?: { command?: string }[] }) =>
      group.hooks?.some((hook) => hook.command?.includes("/.claude/hooks/herdr-agent-state.sh")),
    ) ?? false
  );
}

function setup(user: User, repo: string, skipUpgrade: boolean, gui: boolean) {
  user.mkdir(user.path(".local/bin"));
  for (const tool of ["herdr", "herdr-core", "herdr-app"] as const) {
    if (!gui && tool === "herdr-app") continue;
    installTool(user, tool, skipUpgrade);
    note(user.output(tool, ["--version"]));
  }
  if (!user.which("hc") && !lstatSync(user.path(".local/bin/hc"), { throwIfNoEntry: false }))
    user.run("ln", ["-s", user.which("herdr-core")!, user.path(".local/bin/hc")]);
  linkHerdr(user, repo, gui);
  if (gui) {
    desktop(user);
    seedPreferences(user);
  }
  user.mkdir(user.path(".claude"));
  const status = user.output("herdr", ["integration", "status"]);
  const path = user.path(".claude/settings.json");
  const install = () => user.run("herdr", ["integration", "install", "claude"]);
  // Status checks the generated script only. A local settings file may
  // still need registration, even when that script is current.
  try {
    const registered = hasClaudeHook(user);
    if (!registered && !lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      return install();
    }
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    warn("leaving invalid Claude settings unchanged");
  }
  if (!/^claude: current/m.test(status)) user.preserving(path, install);
}

export function installHerdrCli(ctx: Context) {
  ctx.pkg.install(["curl", "tar", "gzip", "jq", "fzf"], "required");
  setup(ctx.user, ctx.repoDir, ctx.settings.skipUpgrade, false);
}

export function installHerdr(ctx: Context) {
  const libs = {
    apt: ["libxcb1", "libxkbcommon0"],
    dnf: ["libxcb", "libxkbcommon"],
    pacman: ["libxcb", "libxkbcommon"],
  };
  ctx.pkg.install(["curl", "tar", "gzip", "jq", "fzf", ...libs[ctx.pkg.name]]);
  setup(ctx.user, ctx.repoDir, ctx.settings.skipUpgrade, true);
}
