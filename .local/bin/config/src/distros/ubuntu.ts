import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "../lib/context.ts";
import { attempt, capture, output, run } from "../lib/exec.ts";
import { ensureFile, read } from "../lib/files.ts";
import { note } from "../lib/log.ts";
import { download } from "../lib/net.ts";
import { apt, aptUpdate } from "../lib/pkg.ts";
import { step } from "../lib/steps.ts";
import { skipInContainer } from "../lib/system.ts";
import { applications } from "./applications.ts";

const APPS = ["vlc", "flameshot", "gimp", "timeshift", "obs-studio", "lutris", "geary"];

// apps Ubuntu only ships as snaps (thunderbird, chromium) come from flathub instead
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
  "org.mozilla.thunderbird",
  "org.chromium.Chromium",
];

function dpkgArch(): string {
  return output("dpkg", ["--print-architecture"]);
}

/**
 * Writes /etc/apt/keyrings/<name>.gpg (vendors ship armored or binary keys) and
 * /etc/apt/sources.list.d/<name>.sources.
 */
function addAptRepo(
  name: string,
  keyUrl: string,
  uris: string,
  suites: string,
  components: string,
  arch = dpkgArch(),
): void {
  const keyring = `/etc/apt/keyrings/${name}.gpg`;
  mkdirSync("/etc/apt/keyrings", { recursive: true, mode: 0o755 });
  const tmp = mkdtempSync(join(tmpdir(), "dots-key-"));
  try {
    const key = join(tmp, "key");
    download(keyUrl, key);
    if (readFileSync(key, "utf8").includes("-----BEGIN PGP")) {
      run("gpg", ["--dearmor", "--yes", "-o", keyring, key]);
    } else {
      copyFileSync(key, keyring);
    }
    run("chmod", ["0644", keyring]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  ensureFile(
    `/etc/apt/sources.list.d/${name}.sources`,
    `Types: deb\nURIs: ${uris}\nSuites: ${suites}\nComponents: ${components}\nArchitectures: ${arch}\nSigned-By: ${keyring}\n`,
  );
}

/**
 * chrome, brave and 1password rewrite their own sources.list.d/<name>.sources
 * (pointing at their own keyring) from postinst on every install and upgrade,
 * so ours is only a bootstrap: skip it once the package is installed, and drop
 * our keyring when the vendor's file has replaced ours.
 */
function vendorAptRepo(
  pkg: string,
  name: string,
  ...repo: [string, string, string, string, string?]
): void {
  if (apt.isInstalled(pkg))
    return note(`${pkg} already installed; its package manages ${name}.sources`);
  addAptRepo(name, ...repo);
  aptUpdate();
  apt.install([pkg]);
  const sources = read(`/etc/apt/sources.list.d/${name}.sources`) ?? "";
  if (!sources.includes(`/etc/apt/keyrings/${name}.gpg`))
    rmSync(`/etc/apt/keyrings/${name}.gpg`, { force: true });
}

function configureApt(): void {
  aptUpdate();
  apt.install(["software-properties-common", "ca-certificates", "curl", "gpg"]);
  for (const component of ["universe", "multiverse", "restricted"]) {
    run("add-apt-repository", ["-y", "-n", component]);
  }
  // 32-bit libraries for steam/wine
  run("dpkg", ["--add-architecture", "i386"]);
  aptUpdate();
}

function debconf(...selections: string[]): void {
  run("debconf-set-selections", [], { input: `${selections.join("\n")}\n` });
}

function apps(ctx: Context): void {
  configureApt();
  ctx.pkg.install(APPS);
  // steam's license prompt
  debconf("steam steam/question select I AGREE", "steam steam/license note ''");
  ctx.pkg.install(["steam-installer"]);
}

function addFlathub(): void {
  run("flatpak", [
    "remote-add",
    "--if-not-exists",
    "flathub",
    "https://flathub.org/repo/flathub.flatpakrepo",
  ]);
}

function flathub(ctx: Context): void {
  ctx.pkg.install(["flatpak"]);
  addFlathub();
}

function browsers(): void {
  apt.install(["curl", "gpg", "ca-certificates"]);
  vendorAptRepo(
    "google-chrome-stable",
    "google-chrome",
    "https://dl.google.com/linux/linux_signing_key.pub",
    "https://dl.google.com/linux/chrome/deb/",
    "stable",
    "main",
    "amd64",
  );
  vendorAptRepo(
    "brave-browser",
    "brave-browser",
    "https://brave-browser-apt-release.s3.brave.com/brave-browser-archive-keyring.gpg",
    "https://brave-browser-apt-release.s3.brave.com/",
    "stable",
    "main",
  );
  // Mozilla's deb is preferred over Ubuntu's snap transitional package
  addAptRepo(
    "mozilla",
    "https://packages.mozilla.org/apt/repo-signing-key.gpg",
    "https://packages.mozilla.org/apt",
    "mozilla",
    "main",
  );
  // Mozilla's documented pin. Ubuntu's shim is 1:1snapN-..., whose epoch puts
  // it above every Mozilla version, and a priority >= 1000 is what lets apt
  // pick a lower version (apt_preferences(5)); apt-get -y still needs
  // --allow-downgrades to do it
  ensureFile(
    "/etc/apt/preferences.d/mozilla",
    "Package: *\nPin: origin packages.mozilla.org\nPin-Priority: 1000\n",
  );
  aptUpdate();
  // a stock desktop already has Ubuntu's firefox, a transitional deb for the
  // snap, which apt.install would count as installed
  const firefox = capture("dpkg-query", ["-W", "-f=${Status} ${Version}", "firefox"]).stdout;
  if (firefox.includes("install ok installed") && !firefox.includes("snap")) {
    return note("firefox already installed");
  }
  run("apt-get", ["install", "-y", "-q", "--allow-downgrades", "firefox"], {
    env: { DEBIAN_FRONTEND: "noninteractive" },
  });
}

function onePassword(ctx: Context): void {
  apt.install(["curl", "gpg", "ca-certificates"]);
  if (!apt.isInstalled("1password")) {
    // debsig policy so dpkg can verify the package signature (postinst keeps it current)
    const id = "AC2D62742012EA22";
    const keyrings = `/usr/share/debsig/keyrings/${id}`;
    run("install", ["-d", `/etc/debsig/policies/${id}`, keyrings]);
    download(
      "https://downloads.1password.com/linux/debian/debsig/1password.pol",
      `/etc/debsig/policies/${id}/1password.pol`,
    );
    const tmp = mkdtempSync(join(tmpdir(), "dots-1password-"));
    try {
      const key = join(tmp, "1password.asc");
      download("https://downloads.1password.com/linux/keys/1password.asc", key);
      run("gpg", ["--dearmor", "--yes", "-o", `${keyrings}/debsig.gpg`, key]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  vendorAptRepo(
    "1password",
    "1password",
    "https://downloads.1password.com/linux/keys/1password.asc",
    "https://downloads.1password.com/linux/debian/amd64",
    "stable",
    "main",
    "amd64",
  );
  ctx.pkg.install(["1password-cli"]);
}

function flatpaks(ctx: Context): void {
  flathub(ctx);
  if (skipInContainer(ctx, "flatpak app installs")) {
    // The container cannot deploy Flatpaks, but it can catch retired IDs.
    const apps = output("flatpak", [
      "remote-ls",
      "--system",
      "--app",
      "--columns=application",
      "flathub",
    ]);
    const available = new Set(apps.split("\n"));
    const missing = FLATPAKS.filter((app) => !available.has(app));
    if (missing.length) throw new Error(`Unavailable on Flathub: ${missing.join(", ")}`);
    note(`found all ${FLATPAKS.length} apps on Flathub`);
    return;
  }
  const failed: string[] = [];
  for (const pak of FLATPAKS) {
    if (capture("flatpak", ["info", "--system", pak]).status === 0) {
      note(`flatpak already installed: ${pak}`);
      continue;
    }
    note(`installing flatpak: ${pak}`);
    if (attempt("flatpak", ["install", "--system", "--noninteractive", "flathub", pak]) !== 0) {
      failed.push(pak);
    }
  }
  if (failed.length) throw new Error(`Failed to install Flatpaks: ${failed.join(", ")}`);
}

export const ubuntu = applications(apt, [
  step("apps", "GUI applications and Steam (enables i386 and Ubuntu archive components)", apps),
  step("browsers", "Chrome, Brave and Firefox from vendor repositories", browsers),
  step("1password", "1Password and CLI", onePassword),
  step("flathub", "Flatpak and Flathub", flathub),
  step("flatpaks", "Flatpak apps from Flathub", flatpaks),
]);
