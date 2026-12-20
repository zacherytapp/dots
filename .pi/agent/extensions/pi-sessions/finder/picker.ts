import { basename } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  getSelectPageIndex,
  Input,
  matchesKey,
  replaceControlCharacters,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { parseQuery } from "./query.ts";
import { captureTui } from "./reveal.ts";
import { search, type Hit, type Role } from "./search.ts";

const roles: Role[] = ["all", "user", "llm", "tools"];
const clean = (text: string) => replaceControlCharacters(stripTerminalSequences(text));
const field = (text: string, width: number) => truncateToWidth(text, width, "…", true);

function literals(query: string) {
  const { terms, sensitive } = parseQuery(query);
  // Highlighting is optional. Don't compile an unbounded expression after a large paste.
  if (!terms.length || query.length > 1024) return;
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(escaped.join("|"), sensitive ? "gu" : "giu");
}

export async function pick(
  ctx: ExtensionContext,
  all: boolean,
  query: string,
): Promise<Hit | undefined> {
  return ctx.ui.custom<Hit | undefined>(
    (tui, theme, keys, done) => {
      captureTui(tui);
      const muted = (text: string) => theme.fg("muted", text);
      const accent = (text: string) => theme.fg("accent", text);
      const border = (text: string) => theme.fg("border", text);
      const input = new Input({
        prompt: "",
        placeholder: "Search messages…",
        placeholderStyle: muted,
      });
      input.setValue(clean(query));
      let role: Role = "all";
      let hits: Hit[] = [];
      let selected = 0;
      let page = 1,
        previewPage = 1,
        offset = 0;
      let preview: { hit: Hit; width: number; lines: string[] } | undefined;
      let pattern: RegExp | undefined;
      let matchPositions = new WeakMap<Hit, number>();
      let status = "",
        failed = false;
      let controller: AbortController | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;

      function cancelSearch() {
        clearTimeout(timer);
        controller?.abort();
      }

      function refresh(delay = 0) {
        cancelSearch();
        controller = new AbortController();
        const { signal } = controller;
        const value = input.getValue();
        hits = [];
        matchPositions = new WeakMap();
        selected = 0;
        preview = undefined;
        status = "Searching…";
        failed = false;
        timer = setTimeout(async () => {
          try {
            const results = await search(ctx, all, value, role, signal);
            if (signal.aborted) return;
            pattern = literals(value);
            hits = results;
            status = "No matches";
          } catch (error) {
            if (signal.aborted) return;
            failed = true;
            status = clean(error instanceof Error ? error.message : String(error));
          }
          tui.requestRender();
        }, delay);
      }

      function handleInput(data: string) {
        if (controller?.signal.aborted) return;
        if (keys.matches(data, "tui.select.cancel") || matchesKey(data, "ctrl+c"))
          return done(undefined);
        const reverse = matchesKey(data, "shift+tab");
        if (reverse || keys.matches(data, "tui.input.tab")) {
          role = roles[(roles.indexOf(role) + (reverse ? -1 : 1) + roles.length) % roles.length];
          refresh();
        } else if (matchesKey(data, "ctrl+s")) {
          all = !all;
          refresh();
        } else if (matchesKey(data, "ctrl+u") || matchesKey(data, "ctrl+d")) {
          offset +=
            (matchesKey(data, "ctrl+u") ? -1 : 1) * Math.max(1, Math.floor(previewPage / 2));
        } else if (
          keys.matches(data, "tui.select.up") ||
          matchesKey(data, "ctrl+p") ||
          matchesKey(data, "ctrl+k")
        ) {
          selected = Math.max(0, selected - 1);
        } else if (
          keys.matches(data, "tui.select.down") ||
          matchesKey(data, "ctrl+n") ||
          matchesKey(data, "ctrl+j")
        ) {
          // Legacy terminals also report Ctrl-J as Enter. Check movement first.
          selected = Math.min(selected + 1, Math.max(0, hits.length - 1));
        } else if (keys.matches(data, "tui.select.confirm")) {
          if (hits[selected]) return done(hits[selected]);
        } else {
          const index = getSelectPageIndex(keys, data, selected, hits.length, page);
          if (index !== undefined) selected = index;
          else {
            const before = input.getValue();
            input.handleInput(data);
            const value = clean(input.getValue());
            if (value !== input.getValue()) input.setValue(value);
            if (value !== before) refresh(65);
          }
        }
        tui.requestRender();
      }

      function highlight(text: string) {
        return pattern ? text.replace(pattern, (match) => theme.bold(accent(match))) : text;
      }

      function result(hit: Hit, width: number, active: boolean) {
        const label = hit.role === "assistant" ? "llm" : hit.role;
        const color =
          hit.role === "user" ? "success" : hit.role === "assistant" ? "accent" : "warning";
        let prefix = active ? accent("› ") : "  ";
        if (width >= 20) prefix += theme.fg(color, field(label, 7));
        if (all && width >= 42) prefix += muted(field(basename(clean(hit.cwd)) || "/", 11)) + " ";
        let match = matchPositions.get(hit);
        if (match === undefined) {
          match = pattern ? hit.text.search(pattern) : -1;
          matchPositions.set(hit, match);
        }
        const start = Math.max(
          0,
          match - Math.floor(Math.max(0, width - visibleWidth(prefix)) / 4),
        );
        const text = clean(hit.text.slice(start, start + width * 4)).trim();
        const line = field(prefix + (start ? "…" : "") + highlight(text), width);
        return active ? theme.bg("selectedBg", line) : line;
      }

      function detail(hit: Hit, width: number) {
        if (preview?.hit !== hit || preview.width !== width) {
          // Preserve indentation and line breaks, but never replay terminal controls from tool output.
          const text = stripTerminalSequences(hit.text)
            .replace(/\t/g, "    ")
            .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "");
          const lines = wrapTextWithAnsi(text, width);
          preview = { hit, width, lines };
          const re = pattern;
          const first = re ? lines.findIndex((line) => line.search(re) !== -1) : 0;
          offset = first - Math.floor(previewPage / 3);
        }
        const { lines } = preview;
        offset = Math.max(0, Math.min(offset, lines.length - previewPage));
        const range = lines.length > previewPage ? `${offset + 1}/${lines.length} · ` : "";
        const info = [
          hit.tool || hit.role,
          hit.name,
          hit.cwd,
          new Date(hit.timestamp).toLocaleString(),
        ]
          .filter(Boolean)
          .join(" · ");
        return [
          border("─ ") + muted(range + clean(info)),
          ...lines.slice(offset, offset + previewPage).map(highlight),
        ];
      }

      function render(columns: number) {
        const height = Math.max(1, tui.terminal.rows);
        const inset = columns >= 50 ? "  " : "";
        const width = Math.max(1, columns - 2 * inset.length);
        const side = width >= 88 && height >= 7;
        const top = height >= 15 ? 1 : 0;
        const header = height >= 4;
        const footer = height >= 7;
        const body = Math.max(1, height - top - (header ? 2 : 0) - (footer ? 2 : 0) - 1);
        const stacked = !side && body >= 6 && width >= 10;
        page = stacked ? Math.floor(body / 2) : body;
        previewPage = side ? body : stacked ? body - page - 1 : 0;
        const left = side ? Math.floor(width * 0.46) : width;
        const rule = border("─".repeat(width));
        const position = hits.length ? `${selected + 1}/${hits.length}` : "0";
        const scope = all ? "All sessions" : "Current session";
        const title =
          theme.bold(accent("π Find")) +
          (width >= 48
            ? muted(`  ${scope}  ·  ${role === "all" ? "all roles" : role}  ·  ${position}`)
            : muted(`  ${all ? "global" : "local"} · ${role} · ${position}`));
        const lines = header ? [title, rule] : [];
        const results = [accent("❯ ") + input.render(Math.max(1, left - 2))[0]];
        if (!hits.length) results.push(failed ? theme.fg("error", status) : muted(status));
        const start = Math.max(0, Math.min(selected - Math.floor(page / 2), hits.length - page));
        for (let i = start; i < Math.min(start + page, hits.length); i++) {
          results.push(result(hits[i], left, i === selected));
        }
        while (results.length <= page) results.push("");
        const hit = hits[selected];
        const right = hit && previewPage ? detail(hit, side ? width - left - 3 : width) : [];
        if (side) {
          results.forEach((line, i) =>
            lines.push(field(line, left) + border(" │ ") + (right[i] ?? "")),
          );
        } else lines.push(...results, ...right);
        if (footer) {
          while (lines.length < height - top - 2) lines.push("");
          const hint = (binding: string, action: string) => accent(binding) + muted(` ${action}`);
          const hints = [
            hint("Enter", "open"),
            hint("Esc", "close"),
            hint("Tab", "role"),
            hint("^S", "scope"),
            hint("^U/^D", "preview"),
            hint("↑↓", "move"),
            hint("PgUp/Dn", "page"),
          ];
          while (hints.length > 1 && visibleWidth(hints.join("  ")) > width) hints.pop();
          lines.push(rule, hints.join("  "));
        }
        if (top) lines.unshift("");
        return lines.slice(0, height).map((line) => inset + field(line, width) + inset);
      }

      refresh();
      return {
        render,
        handleInput,
        dispose: cancelSearch,
        get focused() {
          return input.focused;
        },
        set focused(value: boolean) {
          input.focused = value;
        },
        invalidate() {
          input.invalidate();
        },
      };
    },
    {
      overlay: true,
      overlayOptions: { width: "100%" },
      blocked: { kind: "question", message: "Find a message" },
    },
  );
}
