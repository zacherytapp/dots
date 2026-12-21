import { existsSync } from "node:fs";
import { capture, run } from "../lib/exec.ts";

export function desktopSession(current: string) {
  const names = current.toLowerCase().split(":");
  if (names.includes("gnome")) return "gnome";
  if (names.includes("hyprland")) return "hyprland";
  return "other";
}

// Use GNOME's own controls. Leave layouts, device routing, power profiles,
// suspend policy and installed shell extensions to the session.
export function gnomeSettings(hasTheme: (name: string) => boolean) {
  const settings: [string, string, string][] = [
    ["org.gnome.desktop.peripherals.mouse", "accel-profile", "adaptive"],
    ["org.gnome.desktop.sound", "allow-volume-above-100-percent", "true"],
    ["org.gnome.desktop.calendar", "show-weekdate", "true"],
    ["org.gnome.desktop.interface", "clock-format", "12h"],
    ["org.gnome.desktop.notifications", "show-banners", "true"],
    ["org.gnome.desktop.screensaver", "lock-enabled", "true"],
    ["org.gnome.desktop.wm.keybindings", "close", "['<Super><Shift>Q']"],
    ["org.gnome.shell.keybindings", "show-screenshot-ui", "['Print']"],
  ];
  if (hasTheme("Bibata-Modern-Ice")) {
    settings.push(
      ["org.gnome.desktop.interface", "cursor-theme", "Bibata-Modern-Ice"],
      ["org.gnome.desktop.interface", "cursor-size", "24"],
    );
  }
  if (hasTheme("Papirus-Dark"))
    settings.push(["org.gnome.desktop.interface", "icon-theme", "Papirus-Dark"]);
  return settings;
}

export function seedGnome(applications: string[], apply: boolean, query = capture, write = run) {
  for (const [schema, key, value] of gnomeSettings((name) =>
    applications.some((dir) => existsSync(`${dir}/../icons/${name}/index.theme`)),
  )) {
    const path = "/" + schema.replaceAll(".", "/") + "/" + key;
    const current = query("dconf", ["read", path]);
    if (
      current.status !== 0 ||
      current.stdout.trim() ||
      query("gsettings", ["writable", schema, key]).stdout.trim() !== "true"
    ) {
      console.log("keep", path);
      continue;
    }
    console.log(apply ? "set" : "would set", path, value);
    if (apply) write("gsettings", ["set", schema, key, value]);
  }
}
