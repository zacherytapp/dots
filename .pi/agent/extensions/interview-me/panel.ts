import { getSelectListTheme, type Theme } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  matchesKey,
  truncateToWidth,
  wrapTextWithAnsi,
  type TUI,
  type KeybindingsManager,
} from "@earendil-works/pi-tui";
import { decision, type Question } from "./questions.ts";

export function panel(
  queue: Question[],
  tui: TUI,
  theme: Theme,
  keys: KeybindingsManager,
  done: (send: boolean) => void,
) {
  let index = Math.max(
    0,
    queue.findIndex((q) => !q.answer),
  );
  let scroll = 0;
  let reviewing = false;
  let field: "response" | "feedback" | undefined;
  let editor: Editor | undefined;
  let focused = false;
  const accent = (s: string) => theme.fg("accent", s);
  const muted = (s: string) => theme.fg("muted", s);
  const complete = () => queue.every((q) => q.answer);

  function advance() {
    scroll = 0;
    reviewing = complete();
    if (!reviewing) {
      do {
        index = (index + 1) % queue.length;
      } while (queue[index].answer);
    }
  }

  function edit(key: "response" | "feedback") {
    const q = queue[index];
    field = key;
    editor = new Editor(tui, { borderColor: accent, selectList: getSelectListTheme() });
    editor.focused = focused;
    editor.setText(q[key] ?? "");
    editor.onSubmit = (text) => {
      const value = text.trim();
      if (key === "feedback") q.feedback = value || undefined;
      else if (value) {
        q.response = value;
        q.answer = "custom";
        advance();
      }
      editor = field = undefined;
    };
  }

  function handleInput(data: string) {
    const cancel = keys.matches(data, "tui.select.cancel") || matchesKey(data, "ctrl+c");
    const confirm = keys.matches(data, "tui.select.confirm");
    const q = queue[index];
    if (editor) {
      if (cancel) editor = field = undefined;
      else editor.handleInput(data);
    } else if (cancel) {
      if (!reviewing) return done(false);
      reviewing = false;
      scroll = 0;
    } else if (
      matchesKey(data, "left") ||
      matchesKey(data, "shift+tab") ||
      matchesKey(data, "right") ||
      matchesKey(data, "tab")
    ) {
      const back = matchesKey(data, "left") || matchesKey(data, "shift+tab");
      index = (index + (back ? -1 : 1) + queue.length) % queue.length;
      reviewing = false;
      scroll = 0;
    } else if (keys.matches(data, "tui.select.up")) scroll--;
    else if (keys.matches(data, "tui.select.down")) scroll++;
    else if (reviewing) {
      if (confirm && complete()) return done(true);
      if (confirm) advance();
    } else if (matchesKey(data, "y")) {
      q.answer = "accept";
      advance();
    } else if (matchesKey(data, "e") || confirm) edit("response");
    else if (matchesKey(data, "f")) edit("feedback");
    else if (matchesKey(data, "r")) {
      reviewing = true;
      scroll = 0;
    }
    tui.requestRender();
  }

  return {
    get focused() {
      return focused;
    },
    set focused(value: boolean) {
      focused = value;
      if (editor) editor.focused = value;
    },
    invalidate() {
      editor?.invalidate();
    },
    handleInput,
    refresh() {
      tui.requestRender();
    },
    close() {
      done(false);
    },
    render(width: number) {
      const w = Math.max(1, width - 4);
      const wrap = (s: string) => wrapTextWithAnsi(s, w);
      const q = queue[index];
      const count = queue.filter((item) => item.answer).length;
      const title = reviewing
        ? "Review"
        : `${index + 1}/${queue.length}  ·  ${q.source} ${q.number}`;
      const head = [
        accent(theme.bold(`Grill  ${count}/${queue.length} answered`)) + muted(`   │   ${title}`),
      ];
      const body: string[] = [];
      if (reviewing) {
        for (const [i, item] of queue.entries()) {
          body.push(
            ...wrap(accent(`${i + 1}. ${item.source} ${item.number}  `) + item.question),
            ...wrap(theme.fg(item.answer ? "success" : "warning", decision(item))),
          );
          if (item.feedback) body.push(...wrap(`Feedback: ${item.feedback}`));
          body.push("");
        }
      } else {
        body.push(
          ...wrap(theme.bold(q.question)),
          "",
          theme.fg("success", "Recommendation"),
          ...wrap(q.recommendation),
        );
        if (q.answer)
          body.push("", ...wrap(accent(q.answer === "accept" ? "✓ Accepted" : decision(q))));
        if (q.feedback) body.push(...wrap(`Feedback: ${q.feedback}`));
      }
      const help = editor
        ? "Enter save · Shift+Enter newline · Esc cancel"
        : reviewing
          ? `Enter ${complete() ? "send answers" : "next unanswered"} · Esc back · ← → edit`
          : "Y accept · E answer · F feedback · R review · ← → move · Esc pause";
      const footer = [
        ...(editor
          ? [
              accent(field === "feedback" ? "Feedback (does not accept)" : "Your answer"),
              ...editor.render(w),
            ]
          : []),
        ...wrap(muted(help)),
      ];
      const height = Math.max(1, tui.terminal.rows - head.length - footer.length - 5);
      scroll = Math.max(0, Math.min(scroll, body.length - height));
      const more =
        body.length > height ? ` ↑↓ ${scroll + 1}–${scroll + height}/${body.length} ` : "";
      const rule = muted("─".repeat(w));
      return [
        ...head,
        rule,
        ...body.slice(scroll, scroll + height),
        muted(more) + rule,
        ...footer,
      ].map((line) => truncateToWidth(`  ${line}`, width, "", true));
    },
  };
}
