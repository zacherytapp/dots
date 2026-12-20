import { basename } from "node:path";
import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  getKeybindings,
  getSelectPageIndex,
  matchesKey,
  replaceControlCharacters,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  type TUI,
} from "@earendil-works/pi-tui";
import type { Row } from "./registry.ts";

export type Action = { type: "open" | "new" | "find" | "close"; row?: Row };
const colors = { working: "success", waiting: "warning", idle: "muted", stopped: "dim" } as const;

function clean(value: string) {
  return replaceControlCharacters(stripTerminalSequences(value)).trim();
}

function elapsed(row: Row, now: number) {
  const end = row.status === "stopped" ? row.updated : now;
  const s = Math.max(0, Math.floor((end - row.started) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor(s / 3600) % 24}h`;
}

export function dashboard(
  tui: TUI,
  theme: Theme,
  done: (action: Action) => void,
  list: () => Row[],
  current: () => string,
  keys = getKeybindings(),
) {
  let rows: Row[] = [];
  let selected = 0;
  let failed = false;
  let disposed = false;
  // Title, column labels and rule above; selected path, rule and keys below.
  const pageSize = () => Math.max(1, tui.terminal.rows - (tui.terminal.rows >= 12 ? 6 : 5));

  function refresh() {
    // Registry ordering can change on every heartbeat. Follow the session, not its index.
    const key = rows[selected]?.key ?? current();
    try {
      rows = [...list()];
      failed = false;
    } catch {
      rows = [];
      failed = true;
    }
    const index = rows.findIndex((row) => row.key === key);
    selected = index >= 0 ? index : Math.max(0, Math.min(selected, rows.length - 1));
  }

  refresh();
  const timer = setInterval(() => {
    refresh();
    tui.requestRender();
  }, 1000);
  timer.unref();

  function dispose() {
    disposed = true;
    clearInterval(timer);
  }

  function finish(action: Action) {
    dispose();
    done(action);
  }

  function handleInput(data: string) {
    if (disposed) return;
    if (keys.matches(data, "tui.select.cancel")) return finish({ type: "close" });
    if (matchesKey(data, "n")) return finish({ type: "new" });
    if (matchesKey(data, "/")) return finish({ type: "find" });
    if (!rows.length) return;
    if (keys.matches(data, "tui.select.confirm"))
      return finish({ type: "open", row: rows[selected] });
    if (keys.matches(data, "tui.select.up")) selected = (selected + rows.length - 1) % rows.length;
    else if (keys.matches(data, "tui.select.down")) selected = (selected + 1) % rows.length;
    else {
      const index = getSelectPageIndex(keys, data, selected, rows.length, pageSize());
      if (index === undefined) return;
      selected = index;
    }
    tui.requestRender();
  }

  function render(columns: number): string[] {
    const height = Math.max(1, tui.terminal.rows);
    const inset = columns >= 50 ? 2 : 0;
    const width = Math.max(0, columns - 2 * inset);
    const muted = (text: string) => theme.fg("muted", text);
    const accent = (text: string) => theme.fg("accent", text);
    const field = (text: string, size: number) => truncateToWidth(text, size, "…", true);
    const active = current();
    const now = Date.now();
    const counts = { working: 0, waiting: 0, idle: 0, stopped: 0 };
    for (const row of rows) counts[row.status]++;
    const summary = (Object.keys(counts) as Row["status"][])
      .filter((status) => counts[status])
      .map((status) => theme.fg(colors[status], `${counts[status]} ${status}`))
      .join("  ");
    // Pi can repaint the entire span between changed lines. Keep the header and
    // list stationary while the selection moves within a page.
    const limit = pageSize();
    const start = Math.floor(selected / limit) * limit;
    const end = Math.min(rows.length, start + limit);
    const position = rows.length > limit ? `${start + 1}–${end}/${rows.length}` : `${rows.length}`;
    const title = theme.bold(accent("π Sessions")) + muted(`  ${position}`);
    const lines = [visibleWidth(title + summary) + 3 <= width ? title + "   " + summary : title];
    const rule = theme.fg("border", "─".repeat(width));
    const project = width >= 68 ? Math.floor(width / 4) : 0;
    const children = width >= 50 ? 10 : 0;
    const time = width >= 30 ? 9 : 0;
    const status = width >= 24 ? 11 : 2;
    const name = Math.max(1, width - 2 - project - children - time - status);
    if (rows.length && width >= 30 && height >= 6) {
      lines.push(
        muted(
          "  " +
            field("Session", name) +
            field("Status", status) +
            (project ? field("Project", project) : "") +
            (children ? "Subagents " : "") +
            "  Elapsed",
        ),
      );
    }
    lines.push(rule);
    if (!rows.length)
      lines.push(
        failed
          ? theme.fg("error", "Cannot read sessions. Retrying…")
          : muted("No sessions yet. Press n to start one."),
      );
    for (let i = start; i < end; i++) {
      const row = rows[i];
      const here = row.key === active;
      const badge = here ? (name >= 20 ? " [current]" : " *") : "";
      const label = truncateToWidth(
        clean(row.name) || "Untitled",
        Math.max(1, name - badge.length - 1),
        "…",
      );
      let line = i === selected ? accent("› ") : "  ";
      line += field((here ? accent(theme.bold(label)) : label) + accent(badge), name);
      const mark = row.status === "stopped" ? "○" : "●";
      line += theme.fg(
        colors[row.status],
        status === 2 ? ` ${mark}` : field(`${mark} ${row.status}`, status),
      );
      if (project) line += muted(field(basename(clean(row.cwd)) || "/", project - 1) + " ");
      if (children) line += field(row.children ? String(row.children) : muted("—"), children);
      if (time) line += muted(elapsed(row, now).padStart(time));
      lines.push(i === selected ? theme.bg("selectedBg", line) : line);
    }
    const row = rows[selected];
    const detailVisible = row && height >= 12;
    while (lines.length < height - (detailVisible ? 3 : 2)) lines.push("");
    if (detailVisible) {
      const detail =
        !children && row.children ? `${row.children} agent${row.children === 1 ? "" : "s"} · ` : "";
      const state = !time ? `${row.status} · ${elapsed(row, now)} · ` : "";
      lines.push(muted(`  ${state}${detail}${clean(row.cwd)}`));
    }
    lines.push(rule);
    const key = (id: "up" | "down" | "confirm" | "cancel") =>
      keys.getKeys(`tui.select.${id}`)[0] ?? "";
    const move =
      key("up") === "up" && key("down") === "down" ? "↑↓" : `${key("up")}/${key("down")}`;
    const hint = (binding: string, action: string) => accent(binding) + muted(` ${action}`);
    const hints = [
      hint("n", "new"),
      hint(key("cancel") === "escape" ? "Esc" : key("cancel"), "close"),
    ];
    if (row) hints.unshift(hint(key("confirm") === "enter" ? "Enter" : key("confirm"), "open"));
    if (width >= 40) hints.splice(1, 0, hint("/", "find"));
    if (row && width >= 50) hints.unshift(hint(move, "move"));
    lines.push(
      width < 28 ? `${row ? key("confirm") + " · " : ""}n · ${key("cancel")}` : hints.join("  "),
    );
    const frame = Array<string>(height).fill(" ".repeat(columns));
    for (let i = 0; i < lines.length && i < height; i++) {
      frame[i] = " ".repeat(inset) + field(lines[i], width) + " ".repeat(inset);
    }
    return frame;
  }

  return {
    render,
    handleInput,
    dispose,
    invalidate() {
      /* Render reads the active theme every frame. */
    },
  };
}
