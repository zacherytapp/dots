// Hyprland + Noctalia desktop installer, for Arch and CachyOS.
//
//   desktopInstall  checks first, then installs the session for this distro
//   desktopGreeter  opt-in: noctalia-greeter on greetd as the login screen
//   verifyDesktop   the post-install checks, recorded through the Verifier
//
// Both installers run as root. Only packages are installed here; the config
// itself comes from stowing the repo (.config/hypr, .config/noctalia, ...).
//
// Where each piece comes from:
//   cachyos  cachyos-hypr-noctalia (cachyos repo) pulls the whole stack
//   arch     hyprland, noctalia, uwsm from [extra]; swash from the AUR

import { copyFileSync, existsSync } from "node:fs";
import { capture, run, which } from "../lib/exec.ts";
import { ensureFile, read } from "../lib/files.ts";
import { aurInstall } from "../lib/pkg.ts";
import { warn } from "../lib/log.ts";
import { Verifier } from "../lib/verify.ts";
import {
  MIN_HYPRLAND,
  displayManager,
  hyprlandVersion,
  info,
  noctaliaMajor,
  ok,
  preflight,
  preflightOs,
  versionGe,
  warnLine,
} from "./checks.ts";
import type { Context } from "../lib/context.ts";

// What .config/hypr, .config/noctalia and .config/uwsm use: the session, the
// portals, the apps bound in hypr/config/variables.lua (ghostty, dolphin,
// gnome-text-editor, gnome-calculator, hyprpicker), grim/slurp/jq for
// hypr/scripts/screenshot-window.sh, qt5ct/qt6ct and adw-gtk3 for the
// noctalia qt and gtk templates, and xhost for the autostart.
const PKGS_ARCH = [
  ...["hyprland", "uwsm", "xdg-desktop-portal-hyprland", "xdg-desktop-portal-gtk", "hyprpicker"],
  ...[
    "hyprland-guiutils",
    "noctalia",
    "qt6ct",
    "qt5ct",
    "qt6-wayland",
    "adw-gtk-theme",
    "nwg-look",
  ],
  ...[
    "grim",
    "slurp",
    "wl-clipboard",
    "jq",
    "brightnessctl",
    "ddcutil",
    "xorg-xhost",
    "xdg-user-dirs",
  ],
  ...["ghostty", "dolphin", "kde-cli-tools", "gnome-calculator", "gnome-text-editor"],
  ...["gnome-keyring", "breeze-icons"],
];
const AUR_ARCH = ["swash", "bibata-cursor-theme-bin"];

// cachyos-hypr-noctalia depends on hyprland, noctalia, uwsm, qt6ct, swash and
// the rest of the list above; the extras are what it leaves out
const PKGS_CACHY = [
  ...["cachyos-hypr-noctalia", "hyprland", "noctalia", "uwsm"],
  ...[
    "xdg-desktop-portal-gtk",
    "qt5ct",
    "qt6-wayland",
    "ghostty",
    "jq",
    "xdg-user-dirs",
    "breeze-icons",
  ],
];

const BIBATA = "Bibata-Modern-Ice";

function hyprlandCandidate(): string {
  const installed = hyprlandVersion();
  if (installed && versionGe(installed, MIN_HYPRLAND)) return installed;
  const out = capture("pacman", ["-Si", "hyprland"]).stdout;
  const ver = /^Version\s*:\s*(\S+)/m.exec(out)?.[1] ?? "";
  return ver.replace(/-[^-]*$/, "");
}

function installArch(ctx: Context): void {
  ctx.pkg.install(PKGS_ARCH);
  aurInstall(ctx.user, AUR_ARCH);
}

function installCachy(ctx: Context): void {
  ctx.pkg.install(PKGS_CACHY);
  // bibata comes from the AUR (the uwsm env and gtk settings use it)
  if (!existsSync(`/usr/share/icons/${BIBATA}`)) aurInstall(ctx.user, ["bibata-cursor-theme-bin"]);
}

const LOGIND_NOCTALIA = "/etc/systemd/logind.conf.d/10-noctalia.conf";

/**
 * noctalia binds the power/sleep keys (hypr/config/binds.lua) and locks before
 * suspend; without this drop-in logind acts on them itself (power key = instant
 * poweroff).
 */
function powerKeys(): void {
  const changed = ensureFile(
    LOGIND_NOCTALIA,
    `# Installed by dots .local/bin/config: noctalia handles these keys and idle.
[Login]
HandlePowerKey=ignore
HandleSuspendKey=ignore
HandleHibernateKey=ignore
IdleAction=ignore
`,
  );
  // reload, not restart: restarting logind ends the running sessions
  if (changed && existsSync("/run/systemd/system")) run("systemctl", ["reload", "systemd-logind"]);
}

/** Checks, then installs the hyprland + noctalia session for this distro. */
export function desktopInstall(ctx: Context): void {
  const { distro } = ctx;

  // version/arch checks that need no repo changes
  if (!preflightOs(ctx)) throw new Error("desktop checks failed, nothing was installed");

  const candidate = hyprlandCandidate();
  if (!candidate) throw new Error(`no hyprland package found for ${distro}`);
  if (!preflight(candidate)) throw new Error("desktop checks failed, nothing was installed");

  switch (distro) {
    case "cachyos":
      installCachy(ctx);
      break;
    case "arch":
      installArch(ctx);
      break;
  }
  powerKeys();

  const v = new Verifier(process.env.PATH ?? "");
  verifyDesktop(ctx, v);
  if (v.failures.length > 0) throw new Error(`desktop verify failed: ${v.failures.join(", ")}`);
}

const GREETD_CONFIG = `[terminal]
vt = 1

[default_session]
command = "/usr/bin/noctalia-greeter-session"
user = "greeter"
`;

/** Opt-in: noctalia-greeter (greetd) as the login screen, with passwordless appearance sync for the user. */
export function desktopGreeter(ctx: Context): void {
  if (ctx.distro !== "arch" && ctx.distro !== "cachyos")
    throw new Error("unsupported greeter distro");
  if (!which("noctalia")) throw new Error("install the desktop first (noctalia is missing)");

  ctx.pkg.install(["greetd", "noctalia-greeter"]);

  const config = "/etc/greetd/config.toml";
  const current = read(config);
  if (current === null || !current.includes("noctalia-greeter-session")) {
    if (current !== null) copyFileSync(config, `${config}.pre-noctalia`);
    ensureFile(config, GREETD_CONFIG);
  }

  // lets noctalia's [shell.greeter_sync] auto_sync push the wallpaper and
  // colors without an admin prompt each time
  run("noctalia-greeter", ["passwordless-sync", "enable", ctx.user.name]);

  if (ctx.container || !existsSync("/run/systemd/system")) {
    warn("systemd isn't running (container?), greetd not enabled");
    return;
  }
  const dm = displayManager();
  if (dm && dm !== "greetd") {
    info(`disabling ${dm} in favour of greetd`);
    run("systemctl", ["disable", `${dm}.service`]);
  }
  run("systemctl", ["enable", "greetd.service"]);
  info("greetd takes over at the next boot");
}

/** Post-install checks, recorded through the Verifier so failures count. */
export function verifyDesktop(_ctx: Context, v: Verifier): void {
  v.section("desktop verify");
  v.commands(
    "Hyprland",
    "hyprctl",
    "hyprpicker",
    "noctalia",
    "uwsm",
    "qt6ct",
    "grim",
    "slurp",
    "wl-copy",
    "jq",
    "dolphin",
  );

  const version = hyprlandVersion();
  v.check(
    version
      ? `hyprland ${version} supports the lua config (>= ${MIN_HYPRLAND})`
      : `hyprland >= ${MIN_HYPRLAND} (missing)`,
    () => version !== "" && versionGe(version, MIN_HYPRLAND),
  );

  const major = noctaliaMajor();
  v.check(
    major !== null ? `noctalia v${major} is v5` : "noctalia v5 (missing)",
    () => major !== null && major >= 5,
  );

  if (existsSync("/usr/share/wayland-sessions/hyprland-uwsm.desktop"))
    ok("uwsm hyprland session entry");
  else
    warnLine(
      "no hyprland-uwsm.desktop session entry, start hyprland with 'uwsm start hyprland.desktop'",
    );

  if (existsSync(LOGIND_NOCTALIA)) ok("logind leaves the power/sleep keys to noctalia");
  else
    warnLine(
      "no logind.conf.d/10-noctalia.conf, the power key powers off without noctalia's session menu",
    );
}
