import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters, stripTerminalSequences } from "@earendil-works/pi-tui";
import type { Registry } from "../registry.ts";
import { focus } from "../windows.ts";
import { pick } from "./picker.ts";
import { reveal } from "./reveal.ts";
import type { Hit } from "./search.ts";

async function openMatch(ctx: ExtensionCommandContext, hit: Hit) {
  const sm = ctx.sessionManager;
  if (!sm.getEntry(hit.id)) return ctx.ui.notify("That message is no longer available.", "warning");
  if (!sm.getBranch().some((entry) => entry.id === hit.id)) {
    if (
      !(await ctx.ui.confirm(
        "Switch branch?",
        "Open the branch containing this match without generating a summary?",
      ))
    )
      return;
    // Navigating directly to a user prompt puts it back in the editor. Open
    // the latest continuation instead, so the prompt and response stay visible.
    const descendants = new Set([hit.id]);
    let target = hit.id;
    for (const entry of sm.getEntries()) {
      if (!entry.parentId || !descendants.has(entry.parentId)) continue;
      descendants.add(entry.id);
      target = entry.id;
    }
    if ((await ctx.navigateTree(target, { summarize: false })).cancelled) return;
  }
  if (!(await reveal(ctx, hit.id, hit.toolCallId))) {
    ctx.ui.notify(
      "Cannot scroll to this match. Use the finder preview or Pi fullscreen mode.",
      "info",
    );
  }
}

export async function find(
  ctx: ExtensionCommandContext,
  registry: Registry,
  all: boolean,
  query = "",
) {
  if (ctx.mode !== "tui") throw new Error("Session search requires interactive Pi.");
  const hit = await pick(ctx, all, query);
  if (!hit) return;
  if (!hit.file || hit.file === ctx.sessionManager.getSessionFile()) return openMatch(ctx, hit);
  const label = replaceControlCharacters(
    stripTerminalSequences(`${hit.name || "Untitled"} · ${hit.cwd}`),
  );
  const live = registry.list().find((r) => r.file === hit.file && r.status !== "stopped");
  if (live) {
    if (
      !(await ctx.ui.confirm(
        "Focus live session?",
        `${label}\nAlready open elsewhere. Focus its terminal instead?`,
      ))
    )
      return;
    const notice = await focus(live, ctx);
    if (notice) ctx.ui.notify(notice, "info");
    return;
  }
  if (!(await ctx.ui.confirm("Switch session?", label))) return;
  await ctx.switchSession(hit.file, { withSession: (fresh) => openMatch(fresh, hit) });
}
