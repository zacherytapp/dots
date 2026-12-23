// Runs a distro's install in a fresh container as a sudo-capable, non-root
// user, then `install.sh verify`. From the repo root:
//
//   pnpm test:install <arch|cachy|fedora|ubuntu|debian|all> [step ...]
//
// The build context is the repo's tracked and untracked-but-not-ignored files,
// streamed with tar, so the container sees what a fresh clone (plus local
// edits) would have, minus the wallpaper collection. Step names go to install.sh,
// so one step can be re-tested.
// Output goes to .local/bin/config/test/logs/<distro>[-mode].log.
//
//   IDEMPOTENCY=1  install twice and diff test/snapshot.sh taken after each run;
//                  anything the second run changed is a failure
//   PRESEED=1      seed desktop settings for CLI defaults, or test Stow and keys on Arch
//   NO_VERIFY=1    skip verify, for step subsets that don't install everything
//
// Every mode also fails if the install modified any file in the repo checkout.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";

const network = process.env.TEST_HOST_NETWORK === "1" ? ["--network=host"] : [];
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(TEST_DIR, "..", "..", "..", "..");
const DISTROS = ["arch", "cachy", "fedora", "ubuntu", "debian"] as const;
type Distro = (typeof DISTROS)[number];

const isDistro = (s: string): s is Distro => (DISTROS as readonly string[]).includes(s);

/** Runs inside the container as the test user, from ~/setup/.local/bin/config. */
const CONTAINER_SCRIPT = String.raw`
repo_sums() {
  (cd ~/setup && find . -path ./node_modules -prune -o -type f -print0 |
    sort -z | xargs -0 sha256sum)
}

desktop_state() {
  for path in /etc/systemd/system/display-manager.service /etc/greetd /etc/xdg/autostart \
    /usr/share/{wayland-sessions,xsessions} ~/.config/{autostart,dconf,hypr,noctalia,systemd/user,gtk-3.0,gtk-4.0,mimeapps.list} \
    ~/.local/share/applications ~/.xsession ~/.xinitrc; do
    if [ -e "$path" ] || [ -L "$path" ]; then
      find "$path" -printf '%p %l\n' -type f -exec sha256sum {} + | sort
    fi
  done
  if command -v rpm >/dev/null; then rpm -qa --qf '%{NAME}\n'; else dpkg-query -W | cut -f1; fi |
    grep -Ei '^(hyprland|noctalia|greetd|gdm|lightdm|sddm|gnome-shell|plasma-desktop|xfce4|flatpak|xorg-server|xserver-xorg|xauth|libx11-6|libxcb1|libxkbcommon|uwsm)' | sort
}
case "$DISTRO:$#" in
  ubuntu:0|debian:0|fedora:0)
    if [ -n "$PRESEED" ]; then
      mkdir -p ~/.config/{autostart,dconf,hypr} ~/.local/share/applications || exit 1
      for path in ~/.config/autostart/local.desktop ~/.config/dconf/user ~/.config/hypr/hyprland.lua \
        ~/.config/mimeapps.list ~/.local/share/applications/local.desktop; do
        echo existing >"$path" || exit 1
      done
      sudo mkdir -p /etc/systemd/system /usr/share/xsessions || exit 1
      sudo ln -s /usr/lib/systemd/system/existing.service /etc/systemd/system/display-manager.service || exit 1
      echo existing | sudo tee /usr/share/xsessions/existing.desktop >/dev/null || exit 1
    fi
    desktop_state >/tmp/desktop.before ;;
  arch:*|cachy:*) [ -z "$PRESEED" ] || ./test/preseed.sh seed || exit 1 ;;
esac
repo_sums >/tmp/repo.before
# report every check rather than stopping at the first failure: a failed
# install still runs verify, so one run shows everything that is missing
rc=0
sudo -E ./install.sh "$@" || { echo "install: FAILED"; rc=1; }
if [ -n "$IDEMPOTENCY" ]; then
  ./test/snapshot.sh >/tmp/snap1 || rc=1
  echo "==== second run ===="
  sudo -E ./install.sh "$@" || { echo "install: second run FAILED"; rc=1; }
  ./test/snapshot.sh >/tmp/snap2 || rc=1
fi
if [ -z "$NO_VERIFY" ]; then
  ./install.sh verify || rc=1
fi
if [ -n "$PRESEED" ] && [[ "$DISTRO" = arch || "$DISTRO" = cachy ]]; then
  ./test/preseed.sh check || rc=1
fi
if [ -n "$IDEMPOTENCY" ]; then
  if diff -u /tmp/snap1 /tmp/snap2; then
    echo "idempotency: second run changed nothing"
  else
    echo "idempotency: second run CHANGED state (diff above)"
    rc=1
  fi
fi
if [ -f /tmp/desktop.before ]; then
  diff -u /tmp/desktop.before <(desktop_state) && echo "desktop state unchanged" || rc=1
fi
if diff -u /tmp/repo.before <(repo_sums); then
  echo "repo: install left the checkout unmodified"
else
  echo "repo: install MODIFIED files in the checkout (diff above)"
  rc=1
fi
exit "$rc"
`;

// The collection is over 1 GB, and every build would cache another copy. Docker
// ignores .dockerignore when the context is streamed, so filter it here. Keep
// the fallback that the Noctalia config points to.
const WALLS = ".config/walls/";
const FALLBACK_WALL = `${WALLS}gruvbox1.png`;
const inContext = (f: string): boolean => !f.startsWith(WALLS) || f === FALLBACK_WALL;

function repoFiles(): string[] {
  const res = spawnSync(
    "git",
    ["-C", REPO, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (res.status !== 0) throw new Error(`git ls-files failed: ${res.stderr}`);
  // Unstaged deletions are still listed by --cached
  return res.stdout.split("\0").filter((f) => f && inContext(f) && existsSync(join(REPO, f)));
}

function exitCode(child: ReturnType<typeof spawn>): Promise<number> {
  return new Promise((done) => child.on("close", (code) => done(code ?? 1)));
}

async function build(distro: Distro, log: NodeJS.WritableStream): Promise<boolean> {
  const staging = mkdtempSync(join(tmpdir(), "dots-settings-"));
  try {
    // Match a fresh checkout without running the Git clean filter, which
    // would write this machine's local settings into .git/local-keys.
    const rules = readFileSync(join(TEST_DIR, "../local-keys.jq"), "utf8");
    const settings = [".claude/settings.json", ".pi/agent/settings.json"];
    for (const path of settings) {
      const shared = execFileSync("jq", [
        "-e",
        "--arg",
        "path",
        path,
        rules + " split_settings.shared",
        join(REPO, path),
      ]);
      mkdirSync(join(staging, dirname(path)), { recursive: true });
      writeFileSync(join(staging, path), shared);
    }
    return await buildImage(distro, log, staging, settings);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function buildImage(
  distro: Distro,
  log: NodeJS.WritableStream,
  staging: string,
  settings: string[],
): Promise<boolean> {
  const dockerfile = `.local/bin/config/test/Dockerfile.${distro}`;
  const tar = spawn("tar", ["--null", "-T", "-", "-C", staging, ...settings, "-cf", "-"], {
    cwd: REPO,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const docker = spawn(
    "docker",
    ["build", ...network, "-f", dockerfile, "-t", `dots-setup-test:${distro}`, "-"],
    {
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  tar.stdout.pipe(docker.stdin);
  docker.stdout.pipe(log, { end: false });
  docker.stderr.pipe(log, { end: false });
  tar.stdin.end(
    repoFiles()
      .filter((path) => !settings.includes(path))
      .join("\0"),
  );
  const [tarCode, dockerCode] = await Promise.all([exitCode(tar), exitCode(docker)]);
  return tarCode === 0 && dockerCode === 0;
}

async function test(distro: Distro, steps: string[], echo: boolean): Promise<boolean> {
  const env = process.env;
  const preseed = env.PRESEED ?? "";
  const suffix = `${env.IDEMPOTENCY ? "-idempotency" : ""}${preseed ? "-preseed" : ""}`;
  mkdirSync(join(TEST_DIR, "logs"), { recursive: true });
  const logPath = join(TEST_DIR, "logs", `${distro}${suffix}.log`);
  const file = createWriteStream(logPath);
  const log = echo
    ? new PassThrough().on("data", (chunk: Buffer) => {
        process.stdout.write(chunk);
        file.write(chunk);
      })
    : file;

  const started = Date.now();
  let ok = await build(distro, log);
  if (ok) {
    const run = spawn(
      "docker",
      [
        "run",
        "--rm",
        ...network,
        "--cap-drop=NET_RAW",
        "--name",
        `dots-setup-test-${distro}${suffix}-${process.pid}`,
        "-e",
        `IDEMPOTENCY=${env.IDEMPOTENCY ?? ""}`,
        "-e",
        `PRESEED=${preseed}`,
        "-e",
        `NO_VERIFY=${env.NO_VERIFY ?? ""}`,
        "-e",
        `SKIP_UPGRADE=${env.SKIP_UPGRADE ?? ""}`,
        "-e",
        "FORCE_COLOR=1",
        `dots-setup-test:${distro}`,
        "bash",
        "-c",
        CONTAINER_SCRIPT,
        "_",
        ...steps,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    run.stdout.pipe(log, { end: false });
    run.stderr.pipe(log, { end: false });
    ok = (await exitCode(run)) === 0;
  }
  await new Promise<void>((done) => file.end(done));
  const minutes = ((Date.now() - started) / 60000).toFixed(1);
  console.log(`${ok ? "PASS" : "FAIL"}: ${distro}${suffix} (${minutes} min, log: ${logPath})`);
  return ok;
}

async function main(argv: string[]): Promise<number> {
  const [target, ...steps] = argv;
  if (!target || !(target === "all" || isDistro(target))) {
    console.error(`usage: pnpm test:install <${DISTROS.join("|")}|all> [step ...]`);
    return 2;
  }
  const targets: Distro[] = target === "all" ? [...DISTROS] : [target];
  // one distro streams to the terminal; several run in parallel into their logs
  const results = await Promise.all(targets.map((d) => test(d, steps, targets.length === 1)));
  return results.every(Boolean) ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
