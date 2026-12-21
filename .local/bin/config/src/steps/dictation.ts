import { existsSync, lstatSync, readlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { User } from "../lib/user.ts";
import { capture, run, which } from "../lib/exec.ts";
import { note } from "../lib/log.ts";
import { skipInContainer } from "../lib/system.ts";
import type { Context } from "../lib/context.ts";
import type { Verifier } from "../lib/verify.ts";

const UNIT = "hex.service";
const vendorUnit = "/usr/lib/systemd/user/hex.service";
const unitDir = (user: User) => user.path(".config", "systemd", "user");

const wantsLink = (user: User) => join(unitDir(user), "graphical-session.target.wants", UNIT);
function linkTarget(path: string): string | undefined {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  return stat.isSymbolicLink() ? resolve(dirname(path), readlinkSync(path)) : path;
}

export function enableHexUnit(user: User, vendor = vendorUnit): boolean {
  if (!existsSync(vendor)) throw new Error(vendor + " missing, reinstall hex-bin");
  const local = join(unitDir(user), UNIT);
  const link = wantsLink(user);
  if (linkTarget(local)) throw new Error("Preserved custom unit at " + local);
  const target = linkTarget(link);
  if (target === vendor) return false;
  if (target) throw new Error("Preserved custom enablement at " + link);
  user.mkdir(dirname(link));
  user.run("ln", ["-sT", vendor, link]);
  return true;
}

/** (Re)starts `unit` in the user's running session; otherwise it starts at the next login. */
function restartService(ctx: Context, unit: string, changed: boolean): void {
  if (skipInContainer(ctx, `systemctl --user restart ${unit}`)) return;
  // sudo has no session bus; -M user@ reaches the user's manager from root
  const userctl = ["--user", "-M", `${ctx.user.name}@`];
  const isActive = (unit: string) =>
    capture("systemctl", [...userctl, "is-active", "--quiet", unit]).status === 0;
  const graphical =
    existsSync(`/run/user/${ctx.user.uid}/systemd/private`) && isActive("graphical-session.target");
  if (!graphical) return note(`no graphical session: ${unit} starts at the next login`);
  const active = isActive(unit);
  if (active && !changed) return note(`${unit} already running`);
  run("systemctl", [...userctl, "daemon-reload"]);
  run("systemctl", [...userctl, "restart", unit]);
  note(`${active ? "restarted" : "started"} ${unit}`);
}

/** Starts Hex with the graphical session; its first run downloads the speech model. */
export function setupHex(ctx: Context): void {
  if (!which("hex")) throw new Error("hex is not installed");
  restartService(ctx, UNIT, enableHexUnit(ctx.user));
}

export function hexReady(output: string): boolean {
  const status = JSON.parse(output);
  return (
    status?.model?.installed === true &&
    status.model.error === null &&
    status.model.preparing === null
  );
}

// Output steps can send a local transcript to an external processor. Check
// both global and app-specific modes without printing prompts or rewriting them.
export function localDictation(output: string): boolean {
  const settings: { key: string; value: unknown }[] = JSON.parse(output).settings;
  const mode = settings.find((s) => s.key === "dictation_processing.default_mode")?.value;
  const modes = settings.find((s) => s.key === "dictation_processing.modes")?.value;
  return (
    Array.isArray(modes) &&
    [mode, ...modes].every(
      (m) =>
        m?.post_processing?.enabled === false &&
        Array.isArray(m.transformations) &&
        m.transformations.length === 0,
    )
  );
}

export function verifyDictation(ctx: Context, v: Verifier): void {
  v.section("dictation (Hex)");
  v.commands("hex");
  v.check(
    "packaged Hex enabled",
    () =>
      existsSync(vendorUnit) &&
      linkTarget(wantsLink(ctx.user)) === vendorUnit &&
      !linkTarget(join(unitDir(ctx.user), UNIT)),
  );
  if (
    capture("systemctl", ["--user", "is-active", "--quiet", "graphical-session.target"]).status !==
    0
  )
    return;
  v.runs("Hex running", "systemctl", ["--user", "is-active", "--quiet", UNIT]);
  v.check(
    "Hex loaded from package",
    () =>
      capture("systemctl", [
        "--user",
        "show",
        UNIT,
        "-p",
        "FragmentPath",
        "--value",
      ]).stdout.trim() === vendorUnit,
  );
  v.check("Hex responds with a ready local model", () => {
    const result = capture("hex", ["status", "--json"]);
    return result.status === 0 && hexReady(result.stdout);
  });
  v.check("Hex dictation post-processing and transformations disabled", () => {
    const result = capture("hex", ["settings", "get", "dictation_processing", "--json"]);
    return result.status === 0 && localDictation(result.stdout);
  });
}
