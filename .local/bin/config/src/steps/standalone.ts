import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Context } from "../lib/context.ts";
import { fetchText } from "../lib/net.ts";
import { note } from "../lib/log.ts";
import { step } from "../lib/steps.ts";

const t3 = {
  x64: ["x86_64", "95b89aa63ab319dca5c8179750d07d23b8fbc1ee0d5069101e7a40997e9269c4"],
  arm64: ["arm64", "1fdafc664f8dc47089733c3b4675d2fddd19a0b0745d7a29fda8e1c681eea17d"],
} as const;

export function t3Release(arch: string) {
  if (arch !== "x64" && arch !== "arm64") throw new Error("Unsupported T3 Code architecture");
  const [platform, digest] = t3[arch];
  return {
    url: `https://github.com/pingdotgg/t3code/releases/download/v0.1.17/T3-Code-${platform}.AppImage`,
    digest,
  };
}

function installT3(ctx: Context) {
  const { user } = ctx;
  const current = user.which("t3code");
  if (current && current !== user.path(".local/bin/t3code"))
    return note("keeping existing T3 Code");
  const { url, digest } = t3Release(process.arch);
  if (current) {
    if (user.output("sha256sum", [current]).split(" ")[0] !== digest)
      return note("keeping existing T3 Code");
    return t3Desktop(ctx, current);
  }
  const bin = user.path(".local", "bin");
  user.mkdir(bin);
  const tmp = user.output("mktemp", [bin + "/.t3code.XXXXXXXX"]);
  try {
    user.run("curl", [
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "-fsSL",
      "--retry",
      "3",
      "-o",
      tmp,
      url,
    ]);
    if (user.output("sha256sum", [tmp]).split(" ")[0] !== digest)
      throw new Error("T3 Code SHA-256 mismatch");
    user.run("chmod", ["755", tmp]);
    t3Desktop(ctx, tmp);
    user.run("ln", ["-T", tmp, bin + "/t3code"]);
  } finally {
    user.run("rm", ["-f", tmp]);
  }
}

function t3Desktop({ user, pkg }: Context, image: string) {
  const dependencies = {
    apt: ["libfuse2t64", "libgtk-3-0t64", "libnss3", "libasound2t64", "libgbm1"],
    pacman: ["fuse2", "gtk3", "nss", "alsa-lib", "mesa"],
    dnf: ["fuse-libs", "gtk3", "nss", "alsa-lib", "mesa-libgbm"],
  };
  pkg.install(dependencies[pkg.name]);
  const icon = "icons/hicolor/512x512/apps/t3code.png";
  const entry = user.path(".local/share/applications/t3code.desktop");
  const dest = user.path(".local/share", icon);
  const missing = (path: string) => !lstatSync(path, { throwIfNoEntry: false });
  if (!missing(entry) && !missing(dest)) return;
  const cwd = user.output("mktemp", ["-d"]);
  try {
    const extract = (path: string) => {
      user.run(image, ["--appimage-extract", path], { cwd });
      return join(cwd, "squashfs-root", path);
    };
    if (missing(dest)) user.run("install", ["-Dm644", extract("usr/share/" + icon), dest]);
    if (missing(entry)) {
      const contents = user.readFile(extract("t3code.desktop"));
      if (!contents?.includes("Exec=AppRun %U")) throw new Error("Unexpected T3 desktop entry");
      user.mkdir(dirname(entry));
      user.writeFile(entry, contents.replace("Exec=AppRun %U", "Exec=t3code %U"));
    }
  } finally {
    user.run("rm", ["-rf", cwd]);
  }
}

export function checkedBrowseInstaller(script: string) {
  // fetchText trims the response. Review changes to the stable installer before updating.
  if (
    createHash("sha256").update(script).digest("hex") !==
    "bc11e1d95587fbbd23c71698e1f3a6fd291231326086e9325be5555175dced14"
  )
    throw new Error("Browse installer changed, review its SHA-256 before installing");
  return script;
}

function installBrowse({ user }: Context) {
  if (user.which("browse")) return note("keeping existing Browse");
  const script = checkedBrowseInstaller(fetchText("https://opencode.ai/browse/install"));
  user.run("bash", ["-s", "--", "--channel", "stable", "--no-setup"], { input: script });
  user.run(user.path(".local", "bin", "browse"), ["--version"]);
}

export const standalone = [
  step("t3code", "T3 Code desktop (verified AppImage)", installT3),
  step("browse", "Browse stable CLI without pairing or agent edits", installBrowse),
];

export const antigravity = step(
  "antigravity",
  "Google Antigravity App from CachyOS",
  ({ user, pkg }) => {
    if (!user.which("antigravity")) pkg.install(["antigravity"]);
  },
);
