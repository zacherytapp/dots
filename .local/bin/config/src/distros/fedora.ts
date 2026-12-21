import type { Context } from "../lib/context.ts";
import { capture, run } from "../lib/exec.ts";
import { ensureFile } from "../lib/files.ts";
import { note } from "../lib/log.ts";
import { dnf } from "../lib/pkg.ts";
import { step } from "../lib/steps.ts";
import { skipInContainer } from "../lib/system.ts";
import { applications } from "./applications.ts";

const APPS = [
  "vlc",
  "flameshot",
  "firefox",
  "gimp",
  "gmic-gimp",
  "timeshift",
  "thunderbird",
  "obs-studio",
  "chromium",
  "steam",
  "lutris",
  "geary",
  "mozilla-ublock-origin",
];

const FLATPAKS = [
  "com.spotify.Client",
  "com.rustdesk.RustDesk",
  "com.protonvpn.www",
  "it.mijorus.gearlever",
  "com.mattjakeman.ExtensionManager",
  "us.zoom.Zoom",
  "com.github.tchx84.Flatseal",
  "com.discordapp.Discord",
  "app.openbubbles.OpenBubbles",
  "com.slack.Slack",
];

function enableRepos(ctx: Context): void {
  const version = ctx.os.versionId;
  if (!dnf.isInstalled("rpmfusion-free-release") || !dnf.isInstalled("rpmfusion-nonfree-release")) {
    run("dnf", [
      "install",
      "-y",
      `https://download1.rpmfusion.org/free/fedora/rpmfusion-free-release-${version}.noarch.rpm`,
      `https://download1.rpmfusion.org/nonfree/fedora/rpmfusion-nonfree-release-${version}.noarch.rpm`,
    ]);
  }
}

function browsers(): void {
  // chrome, via the repo definitions shipped by fedora-workstation-repositories
  dnf.install(["dnf5-plugins", "fedora-workstation-repositories"]);
  run("dnf", ["config-manager", "setopt", "google-chrome.enabled=1"]);
  dnf.install(["google-chrome-stable"]);

  run("dnf", [
    "config-manager",
    "addrepo",
    "--overwrite",
    "--from-repofile=https://brave-browser-rpm-release.s3.brave.com/brave-browser.repo",
  ]);
  dnf.install(["brave-browser"]);
}

// the 1password rpm rewrites 1password.repo on every install and upgrade, so
// this repo file is only a bootstrap for the first install
function onePassword(): void {
  if (dnf.isInstalled("1password"))
    return note("1password already installed; its package manages 1password.repo");
  run("rpm", ["--import", "https://downloads.1password.com/linux/keys/1password.asc"]);
  ensureFile(
    "/etc/yum.repos.d/1password.repo",
    `[1password]
name=1Password Stable Channel
baseurl=https://downloads.1password.com/linux/rpm/stable/$basearch
enabled=1
gpgcheck=1
repo_gpgcheck=1
gpgkey=https://downloads.1password.com/linux/keys/1password.asc
`,
  );
  dnf.install(["1password"]);
}

function apps(ctx: Context): void {
  enableRepos(ctx);
  dnf.install(APPS);
}

function flatpak(ctx: Context): void {
  dnf.install(["flatpak"]);
  run("flatpak", [
    "remote-add",
    "--if-not-exists",
    "flathub",
    "https://flathub.org/repo/flathub.flatpakrepo",
  ]);
  if (skipInContainer(ctx, "flatpak app installs")) return;

  for (const pak of FLATPAKS) {
    if (capture("flatpak", ["info", "--system", pak]).status === 0) {
      note(`Flatpak already installed: ${pak}`);
      continue;
    }
    note(`Installing Flatpak: ${pak}`);
    run("flatpak", ["install", "--system", "--noninteractive", "flathub", pak]);
  }
}

export const fedora = applications(dnf, [
  step("apps", "GUI applications and Steam (enables RPM Fusion)", apps),
  step("browsers", "Chrome and Brave", browsers),
  step("1password", "1Password", onePassword),
  step("flatpak", "Flatpak apps from Flathub", flatpak),
]);
