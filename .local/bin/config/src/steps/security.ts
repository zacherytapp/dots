// Firewall, fail2ban, sshd hardening and mDNS. Shared by every distro; the
// differences (firewalld on Fedora, NetworkManager config on Arch) are options.

import { existsSync, unlinkSync } from "node:fs";
import { capture, output, run, succeeds, which } from "../lib/exec.ts";
import { editLines, ensureFile, read } from "../lib/files.ts";
import { note, warn } from "../lib/log.ts";
import { enableService, skipInContainer } from "../lib/system.ts";
import type { Context } from "../lib/context.ts";
import type { Verifier } from "../lib/verify.ts";

export function defaultFirewall(status: string): boolean {
  const rules = status
    .split("\n")
    .map((line) => line.split("#")[0]!.trim().replace(/\s+/g, " "))
    .filter((line) => /\b(ALLOW|LIMIT|REJECT|DENY)\b/.test(line));
  return (
    /^Status: active$/m.test(status) &&
    /^Default: deny \(incoming\), allow \(outgoing\)/m.test(status) &&
    rules.includes("22/tcp LIMIT IN Anywhere") &&
    rules.every(
      (line) =>
        line === "22/tcp LIMIT IN Anywhere" || line === "22/tcp (v6) LIMIT IN Anywhere (v6)",
    )
  );
}

export function standardSshPorts(config: string): boolean {
  const listeners = config.match(/^listenaddress .*$/gm) ?? [];
  return (
    config.match(/^port .*$/gm)?.join() === "port 22" &&
    listeners.every((line) => line.endsWith(":22"))
  );
}

function sshConfig(): string {
  return output(which("sshd") ?? "/usr/sbin/sshd", ["-T"]);
}

/** ufw rules are written to /etc/ufw even while ufw is inactive. */
export function configureUfw(
  ctx: Context,
  opts: { disableFirewalld?: boolean; rulesNeedNetfilter?: boolean } = {},
): void {
  ctx.pkg.install(["ufw"]);
  if (opts.rulesNeedNetfilter && skipInContainer(ctx, "ufw rules and enable (need netfilter)"))
    return;
  if (!ctx.container && (ctx.distro === "arch" || ctx.distro === "cachyos")) {
    run("ssh-keygen", ["-A"]); // sshd -T needs server host keys before first startup
  }
  if (!ctx.container && !standardSshPorts(sshConfig())) {
    throw new Error("Review custom SSH ports and recovery access before configuring UFW");
  }
  const ufw = (...args: string[]) => run("ufw", args);
  ufw("limit", "22/tcp");
  ufw("default", "deny", "incoming");
  ufw("default", "allow", "outgoing");
  if (skipInContainer(ctx, "ufw enable")) return;
  if (opts.disableFirewalld) capture("systemctl", ["disable", "--now", "firewalld"]);
  ufw("--force", "enable");
  enableService(ctx, "ufw.service");
  if (!defaultFirewall(output("ufw", ["status", "verbose"], { env: { LC_ALL: "C" } }))) {
    warn(
      "UFW differs from the SSH-only policy. Review sudo ufw status numbered before removing any rules.",
    );
  }
}

function installPolicy(path: string, content: string): boolean {
  if (existsSync(path) && read(path) !== content) {
    throw new Error(`Review existing ${path} before merging installer policy`);
  }
  return ensureFile(path, content);
}

export function configureFail2ban(ctx: Context, jailLocal: string): void {
  ctx.pkg.install(["fail2ban"]);
  const jail = read(jailLocal);
  if (!jail) throw new Error(`Missing ${jailLocal}`);
  installPolicy("/etc/fail2ban/jail.local", jail);
  if (ctx.container) return;
  run("fail2ban-client", ["-t"]);
  const running = succeeds("systemctl", ["is-active", "--quiet", "fail2ban.service"]);
  enableService(ctx, "fail2ban.service");
  if (running) run("fail2ban-client", ["reload"]);
  // The daemon can still be loading its jails after systemctl returns.
  for (let retry = 0; retry < 10; retry++) {
    if (succeeds("fail2ban-client", ["status", "sshd"])) return;
    run("sleep", ["1"]);
  }
  throw new Error("fail2ban sshd jail did not start");
}

export function hardenedSsh(config: string): boolean {
  return /^permitrootlogin no$/m.test(config);
}

export function hardenSshd(ctx: Context): void {
  const path = "/etc/ssh/sshd_config.d/10-hardening.conf";
  if (!ctx.container) {
    run("/usr/bin/sshd", ["-t"]);
  }
  const created = installPolicy(path, "PermitRootLogin no\n");
  if (ctx.container) return;
  try {
    run("/usr/bin/sshd", ["-t"]);
    if (!hardenedSsh(sshConfig())) throw new Error("sshd ignores PermitRootLogin no");
  } catch (error) {
    if (created) unlinkSync(path);
    throw error;
  }
  if (succeeds("systemctl", ["is-active", "--quiet", "sshd.service"])) {
    run("systemctl", ["reload", "sshd.service"]);
  }
}

export function startProtectedSsh(ctx: Context): void {
  if (ctx.container) return hardenSshd(ctx);
  run("fail2ban-client", ["status", "sshd"], { quiet: true });
  run("ssh-keygen", ["-A"]);
  if (
    !standardSshPorts(sshConfig()) ||
    !defaultFirewall(output("ufw", ["status", "verbose"], { env: { LC_ALL: "C" } }))
  ) {
    throw new Error("Check SSH port and UFW policy before enabling sshd");
  }
  hardenSshd(ctx);
  enableService(ctx, "sshd.service");
}

export function verifySecurity(ctx: Context, v: Verifier): void {
  v.check("fail2ban jail.local", () => existsSync("/etc/fail2ban/jail.local"));
  v.check("sshd hardening drop-in", () => existsSync("/etc/ssh/sshd_config.d/10-hardening.conf"));
  v.check("NetworkManager MAC randomization policy", () => read(macPath) === macPolicy);
  if (ctx.container) return;
  for (const unit of ["sshd", "fail2ban", "ufw"]) {
    for (const state of ["enabled", "active"]) {
      v.runs(`${unit} ${state}`, "systemctl", [`is-${state}`, "--quiet", unit + ".service"]);
    }
  }
  v.runs("fail2ban sshd jail", "sudo", ["-n", "fail2ban-client", "status", "sshd"]);
  v.check("effective sshd policy (port 22, no root)", () => {
    const config = output("sudo", ["-n", "sshd", "-T"]);
    return hardenedSsh(config) && standardSshPorts(config);
  });
  v.check("active UFW, deny incoming, limit SSH only", () =>
    defaultFirewall(output("sudo", ["-n", "ufw", "status", "verbose"], { env: { LC_ALL: "C" } })),
  );
}

const macPath = "/etc/NetworkManager/conf.d/randomize_mac_address.conf";
const macPolicy =
  "[connection-mac-randomization]\nwifi.cloned-mac-address=random\nethernet.cloned-mac-address=random\n";

export function randomizeMac(): void {
  installPolicy(macPath, macPolicy);
}

/** Resolve .local hostnames through avahi (wiki.archlinux.org/title/Avahi). */
export function enableMdns(ctx: Context): void {
  const nsconf = "/etc/nsswitch.conf";
  const text = read(nsconf) ?? "";
  if (!/^hosts:.*mdns_minimal/m.test(text)) {
    const anchor = /^hosts:.* resolve/m.test(text) ? " resolve" : " dns";
    editLines(nsconf, (line) =>
      line.startsWith("hosts:")
        ? line.replace(anchor, ` mdns_minimal [NOTFOUND=return]${anchor}`)
        : line,
    );
  }
  note((read(nsconf) ?? "").split("\n").find((l) => l.startsWith("hosts:")) ?? "no hosts: line");
  enableService(ctx, "avahi-daemon.service");
}
