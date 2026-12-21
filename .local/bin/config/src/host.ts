// Run as the desktop user. Never replace a live setting, including a broken link.
import { existsSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { desktopSession, seedGnome } from "./desktop/preferences.ts";
import { profile } from "./lib/profiles.ts";

export function desktopFiles(
  name: string,
  home: string,
  config: string,
  state: string,
  applications: string[],
  session: ReturnType<typeof desktopSession>,
) {
  const host = profile(name);
  const files = new Map<string, string>();
  files.set(join(config, "git/ignore"), "**/.claude/settings.local.json\n");
  if (session === "hyprland")
    files.set(join(config, "hypr/local/variables.lua"), `MONITOR_SCALE = ${host.scale}\n`);
  for (const [id, title, exec] of host.autostart) {
    files.set(
      join(config, "autostart", id + ".desktop"),
      `[Desktop Entry]\nType=Application\nName=${title}\nTryExec=${exec.split(" ")[0]}\nExec=${exec}\n`,
    );
  }
  const installed = (id: string) => applications.some((dir) => existsSync(join(dir, id)));
  const terminal = ["com.mitchellh.ghostty.desktop", "kitty.desktop"].find(installed);
  if (terminal) files.set(join(config, "xdg-terminals.list"), terminal + "\n");
  const browser = [
    "zen.desktop",
    "firefox.desktop",
    "org.mozilla.firefox.desktop",
    "firefox-esr.desktop",
    "firefox_firefox.desktop",
  ].find(installed);
  const defaults = Object.entries(host.defaults).flatMap(([type, id]) => {
    const target =
      id === "zen.desktop"
        ? browser
        : type === "inode/directory" && session === "gnome"
          ? "org.gnome.Nautilus.desktop"
          : id;
    return target && installed(target) ? [type + "=" + target + ";"] : [];
  });
  if (defaults.length)
    files.set(
      join(config, "mimeapps.list"),
      "[Default Applications]\n" + defaults.join("\n") + "\n",
    );
  const wall = join(home, host.wallpaper);
  if (session === "hyprland" && existsSync(wall))
    files.set(
      join(state, "noctalia/settings.toml"),
      `[wallpaper.default]\npath = ${JSON.stringify(wall)}\n`,
    );
  return files;
}

export function seed(files: Map<string, string>, apply: boolean) {
  for (const [path, content] of files) {
    if (lstatSync(path, { throwIfNoEntry: false })) {
      console.log("keep", path);
      continue;
    }
    console.log(apply ? "create" : "would create", path);
    if (apply) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content, { flag: "wx", mode: 0o600 });
    }
  }
}

if (import.meta.main) {
  const [name, flag, ...extra] = process.argv.slice(2);
  if (!name || (flag !== undefined && flag !== "--apply") || extra.length)
    throw new Error("usage: node src/host.ts behemoth [--apply]");
  if (process.getuid?.() === 0 && flag) throw new Error("Run as the desktop user");
  const home = homedir();
  const env = process.env;
  const apps = [
    env.XDG_DATA_HOME || join(home, ".local/share"),
    ...(env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"),
  ].map((dir) => join(dir, "applications"));
  const session = desktopSession(env.XDG_CURRENT_DESKTOP ?? "");
  seed(
    desktopFiles(
      name,
      home,
      env.XDG_CONFIG_HOME || join(home, ".config"),
      env.XDG_STATE_HOME || join(home, ".local/state"),
      apps,
      session,
    ),
    flag === "--apply",
  );
  if (session === "gnome") seedGnome(apps, flag === "--apply");
}
