import { execFile } from "node:child_process";
import { promisify } from "node:util";

export type Target =
  | { kind: "repo" }
  | { kind: "commit"; sha: string }
  | { kind: "branch" | "tag" | "revision"; ref: string; path?: string; lines?: [number, number] };

const encodePath = (value: string) => value.split("/").map(encodeURIComponent).join("/");

export async function repository(remote: string) {
  const scp = !remote.includes("://") && /^(?:[^/@:]+@)?([\w.-]+):(.+)$/.exec(remote);
  let url: URL;
  try {
    url = scp ? new URL(`ssh://${scp[1]}/`) : new URL(remote);
  } catch {
    throw new Error("Expected an SSH, Git or HTTP(S) remote.");
  }
  if (!["ssh:", "git:", "http:", "https:"].includes(url.protocol))
    throw new Error("Unsupported Git remote protocol.");
  let host = url.hostname.toLowerCase();
  if (url.protocol === "ssh:" && /^[a-z0-9_][\w-]*$/i.test(host)) {
    try {
      const { stdout } = await promisify(execFile)("ssh", ["-G", host], { timeout: 3000 });
      const alias = /^hostname ([\w.-]+)$/im.exec(stdout)?.[1];
      if (alias) host = alias.toLowerCase();
    } catch {
      /* SSH config lookup is optional. */
    }
  }
  const path = (scp ? encodePath(scp[2]) : url.pathname)
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.git$/, "");
  if (!host || !path || path.split("/").some((part) => part === ".."))
    throw new Error("Invalid repository URL.");
  const origin = url.protocol.startsWith("http") ? url.origin : `https://${host}`;
  const forge = /(?:^|[.-])(github|gitlab|bitbucket|codeberg|gitea|forgejo|sr\.ht)(?:[.-]|$)/.exec(
    host,
  )?.[1];
  return { root: `${origin}/${path}`, forge };
}

export function browseUrl(root: string, forge: string, target: Target) {
  if (target.kind === "repo") return root;
  const gitlab = forge === "gitlab";
  const bitbucket = forge === "bitbucket";
  const srht = forge === "sr.ht";
  const base = gitlab ? `${root}/-` : root;
  if (target.kind === "commit") return `${base}/${bitbucket ? "commits" : "commit"}/${target.sha}`;

  const file = !!target.path && !target.path.endsWith("/");
  const ref = encodePath(target.ref);
  const path = encodePath(target.path ?? "").replace(/\/$/, "");
  let url: string;
  if (bitbucket) url = `${base}/src/${ref}/${path}`;
  else if (srht) url = `${base}/tree/${ref}${path ? `/item/${path}` : ""}`;
  else if (gitlab || forge === "github")
    url = `${base}/${file ? "blob" : "tree"}/${ref}${path ? "/" + path : ""}`;
  else
    url = `${base}/src/${target.kind === "revision" ? "commit" : target.kind}/${ref}${path ? "/" + path : ""}`;
  if (!target.lines) return url;
  const [start, end] = target.lines;
  const prefix = bitbucket ? "#lines-" : "#L";
  const separator = bitbucket ? ":" : gitlab ? "-" : "-L";
  return url + prefix + start + (start === end ? "" : separator + end);
}
