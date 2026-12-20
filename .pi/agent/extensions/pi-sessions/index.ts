import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  CustomEditor,
  getAgentDir,
  SessionManager,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";
import { activity, currentRoute, snapshot } from "./desktop.mjs";
import { dashboard, type Action } from "./dashboard.ts";
import { registerHandoff } from "./handoff.ts";
import { find } from "./finder/index.ts";
import { registerNaming } from "./naming.ts";
import { Registry, type Row } from "./registry.ts";
import { currentPane, focus, launch } from "./windows.ts";

// History provides names for untitled sessions without copying prompt text to the registry.
async function history(signal: AbortSignal): Promise<Row[]> {
  const sessions = await SessionManager.listAll(undefined, signal);
  return sessions.map((s) => ({
    key: s.path,
    file: s.path,
    name: s.name || s.firstMessage.slice(0, 120),
    cwd: s.cwd,
    started: s.created.getTime(),
    updated: s.modified.getTime(),
    status: "stopped",
    children: 0,
    pid: 0,
  }));
}

function combine(saved: Row[], tracked: Row[]) {
  const rows = new Map(saved.map((r) => [r.key, r]));
  for (const r of tracked) {
    if (r.status === "stopped" && (!r.file || !existsSync(r.file))) continue;
    rows.set(r.key, { ...r, name: r.name || rows.get(r.key)?.name || `Pi · ${r.pid}` });
  }
  const rank = { waiting: 0, working: 1, idle: 2, stopped: 3 };
  return [...rows.values()].sort(
    (a, b) => rank[a.status] - rank[b.status] || b.updated - a.updated,
  );
}

function startFooter(ctx: ExtensionContext, registry: Registry, current: string) {
  let previous: string | undefined;
  function refresh() {
    const { theme } = ctx.ui;
    let text: string;
    try {
      let working = 0,
        waiting = 0;
      for (const session of registry.list()) {
        if (session.key === current) continue;
        if (session.status === "working") working++;
        if (session.status === "waiting") waiting++;
      }
      const attention = `${waiting} waiting`;
      text = [
        theme.fg("muted", "← Sessions"),
        waiting ? theme.bold(theme.fg("warning", attention)) : theme.fg("dim", attention),
        theme.fg(working ? "success" : "dim", `${working} working`),
      ].join(theme.fg("dim", " · "));
    } catch {
      text = theme.fg("warning", "← Sessions · unavailable");
    }
    if (text === previous) return;
    ctx.ui.setStatus("pi-sessions", text);
    previous = text;
  }
  refresh();
  const timer = setInterval(refresh, 1000).unref();
  return () => {
    clearInterval(timer);
    ctx.ui.setStatus("pi-sessions", undefined);
  };
}

export default function sessions(pi: ExtensionAPI) {
  let registry: Registry;
  let row: Row | undefined;
  let busy = false,
    waiting = false,
    question = false,
    showing = false;
  const desktop = activity();
  let offFailure: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;
  let stopFooter: (() => void) | undefined;
  let close: (() => void) | undefined;

  function publish() {
    if (!row) return;
    row.status =
      waiting || (!busy && question) ? "waiting" : busy || row.children ? "working" : "idle";
    row.updated = Date.now();
    registry.write(row);
    desktop.update(snapshot(row), row.desktop, pi.events);
  }

  async function show(ctx: ExtensionCommandContext) {
    if (!row || showing || waiting) return;
    showing = true;
    const controller = new AbortController();
    try {
      let saved: Row[] = [];
      void history(controller.signal)
        .then((rows) => {
          saved = rows;
        })
        .catch(() => {
          if (!controller.signal.aborted)
            ctx.ui.notify(
              "Could not load session history. Showing tracked sessions only.",
              "warning",
            );
        });
      const list = () => combine(saved, registry.list());
      const action = await ctx.ui.custom<Action>(
        (tui, theme, bindings, done) => {
          close = () => done({ type: "close" });
          return dashboard(tui, theme, done, list, () => row?.key ?? "", bindings);
        },
        { overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", margin: 0 } },
      );
      close = undefined;
      if (!row || !action || action.type === "close") return;
      controller.abort();
      if (action.type === "find") return await find(ctx, registry, true);
      let notice: string | undefined;
      if (action.type === "new") {
        notice = await launch(ctx, getAgentDir(), ctx.cwd);
      } else {
        // Refresh after selection: a stopped transcript may already have been resumed.
        const target = list().find((r) => r.key === action.row?.key);
        if (!target || target.key === row.key) return;
        if (target.status === "stopped") {
          if (!target.file) throw new Error("This session was not saved.");
          notice = await launch(ctx, getAgentDir(), target.cwd || ctx.cwd, target.file);
        } else notice = await focus(target, ctx);
      }
      if (notice && row) ctx.ui.notify(notice, "info");
    } catch (error) {
      if (row)
        ctx.ui.notify(`Sessions: ${error instanceof Error ? error.message : error}`, "error");
    } finally {
      controller.abort();
      close = undefined;
      showing = false;
    }
  }

  registerHandoff(pi, () => registry);
  pi.registerCommand("find", {
    description: "Search every branch of this session",
    handler: (query, ctx) => find(ctx, registry, false, query),
  });
  pi.registerCommand("find-all", {
    description: "Search messages across saved sessions",
    handler: (query, ctx) => find(ctx, registry, true, query),
  });
  registerNaming(pi);
  pi.registerCommand("sessions", {
    description: "Manage Pi sessions (← in an empty editor)",
    handler: (_, ctx) => show(ctx),
  });
  let refreshRoute: NodeJS.Timeout | undefined;
  pi.on("session_start", async (_, ctx) => {
    if (ctx.mode !== "tui") return;
    registry = new Registry(join(getAgentDir(), "session-status"));
    const sm = ctx.sessionManager;
    const file = sm.getSessionFile();
    busy = !ctx.isIdle();
    row = {
      desktop: await currentRoute(),
      key: file ?? sm.getSessionId(),
      file,
      name: sm.getSessionName() ?? "",
      cwd: ctx.cwd,
      pid: process.pid,
      pane: currentPane(),
      started: Date.now(),
      updated: Date.now(),
      status: "idle",
      children: 0,
    };
    publish();
    if (process.env.TMUX && !process.env.PI_DESKTOP) {
      refreshRoute = setInterval(async () => {
        const desktop = await currentRoute();
        if (row && desktop !== row.desktop) {
          row.desktop = desktop;
          publish();
        }
      }, 3000).unref();
    }
    offFailure = pi.events.on("background-tasks:failed", (data) => {
      const id = (data as { id?: string })?.id;
      if (!row || !id || !/^task-[\w-]+$/.test(id)) return;
      row.failedTask = id;
      publish();
    });
    stopFooter = startFooter(ctx, registry, row.key);
    unsubscribe = pi.events.on("pi-sessions:children", (data) => {
      const count = (data as { count?: number })?.count;
      if (
        !row ||
        typeof count !== "number" ||
        !Number.isSafeInteger(count) ||
        count < 0 ||
        count === row.children
      )
        return;
      row.children = count;
      publish();
    });
    pi.events.emit("pi-sessions:query", {});

    // Bind in the editor, not globally: other selectors and dialogs own their arrow keys.
    const previous = ctx.ui.getEditorComponent();
    ctx.ui.setEditorComponent((tui, theme, bindings) => {
      const editor =
        previous?.(tui, theme, bindings) ??
        new CustomEditor(tui, theme, bindings, { embedWorkingStatus: true });
      const handle = editor.handleInput.bind(editor);
      editor.handleInput = (data) => {
        if (
          matchesKey(data, "left") &&
          !editor.getText() &&
          !("isShowingAutocomplete" in editor && editor.isShowingAutocomplete())
        ) {
          // Submit the command so Pi supplies the session-switching command context.
          editor.onSubmit?.("/sessions");
        } else handle(data);
      };
      return editor;
    });
  });
  pi.on("session_info_changed", (e) => {
    if (row) {
      row.name = e.name ?? "";
      publish();
    }
  });
  pi.on("agent_start", () => {
    question = false;
    if (row) row.outcome = undefined;
    busy = true;
    publish();
  });
  pi.on("agent_settled", (event, ctx) => {
    if (!row) return;
    busy = false;
    // A plain-text follow-up has no prompt event. Only infer it from a completed final reply.
    const leaf = ctx.sessionManager.getLeafEntry();
    const message = leaf?.type === "message" ? leaf.message : undefined;
    row.outcome = event.aborted
      ? "aborted"
      : message?.role === "assistant" && message.stopReason === "error"
        ? "error"
        : "done";
    if (!event.aborted && message?.role === "assistant" && message.stopReason === "stop") {
      const last = message.content.findLast((part) => part.type === "text");
      question = !!last && /[?？][*_]*\s*$/.test(last.text);
    }
    publish();
  });
  pi.on("ui_prompt_start", (e) => {
    if (showing && e.kind === "custom") return;
    waiting = true;
    publish();
  });
  pi.on("ui_prompt_end", () => {
    if (waiting) {
      waiting = false;
      publish();
    }
  });
  pi.on("session_shutdown", async () => {
    close?.();
    stopFooter?.();
    unsubscribe?.();
    offFailure?.();
    clearInterval(refreshRoute);
    if (row) {
      if (row.status === "waiting") pi.events.emit("herdr:blocked", { active: false });
      registry.write({ ...row, status: "stopped", children: 0, updated: Date.now() });
    }
    row = undefined;
    await desktop.close();
  });
}
