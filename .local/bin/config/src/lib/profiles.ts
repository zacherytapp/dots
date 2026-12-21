export const behemoth = {
  hostname: "behemoth",
  scale: 1.25,
  wallpaper: "Pictures/walls/gruvbox1.png",
  autostart: [
    ["t3code", "T3 Code", "t3code %U"],
    ["com.onepassword.OnePassword", "1Password", "/opt/1Password/1password --silent"],
    ["remmina-applet", "Remmina", "remmina -i"],
  ],
  defaults: {
    "inode/directory": "org.kde.dolphin.desktop",
    "text/plain": "org.gnome.TextEditor.desktop",
    "text/html": "zen.desktop",
    "x-scheme-handler/http": "zen.desktop",
    "x-scheme-handler/https": "zen.desktop",
  },
} as const;

export function profile(name: string) {
  if (name === behemoth.hostname) return behemoth;
  throw new Error(`Unknown host profile: ${name}`);
}

export function setupHostname(env: NodeJS.ProcessEnv): string {
  const selected = env.SETUP_PROFILE ? profile(env.SETUP_PROFILE) : undefined;
  return env.SETUP_HOSTNAME || selected?.hostname || "";
}
