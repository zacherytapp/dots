import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Component, ScrollView, TUI } from "@earendil-works/pi-tui";

// Pi 1.10 passes a stable renderer proxy to the picker, not to command handlers.
let renderer: TUI | undefined;
export function captureTui(tui: TUI) {
  renderer = tui;
}

// Keep private Pi layout and component fields confined to this adapter.
type Block = Component & {
  messageId?: string;
  toolCallId?: string;
  lastMessage?: { timestamp?: number };
  text?: string;
  command?: string;
};
type Group = Component & { children: Block[] };

function unlabelledText(entry: SessionEntry) {
  if (entry.type !== "message") return;
  const m = entry.message;
  if (m.role === "bashExecution") return m.command;
  if (m.role === "user")
    return typeof m.content === "string"
      ? m.content
      : m.content
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("");
}

function locate(chat: Block[], entries: SessionEntry[], id: string, toolCallId?: string) {
  const entry = entries.find((e) => e.id === id);
  if (entry?.type !== "message") return;
  const message = entry.message;
  // Calls and results share one component, distinct from the assistant's prose.
  const call = toolCallId ?? (message.role === "toolResult" ? message.toolCallId : undefined);
  if (call) return chat.find((block) => block.toolCallId === call);
  const saved = chat.find((block) => block.messageId === id);
  if (saved) return saved;
  if (message.role === "assistant") {
    if (!Number.isFinite(message.timestamp)) return;
    return chat.find(
      (block) => !block.messageId && block.lastMessage?.timestamp === message.timestamp,
    );
  }

  // Live prompts and !commands have no IDs. Count equal occurrences in the
  // rendered context, not the whole branch (which can include compacted turns).
  const text = unlabelledText(entry);
  if (!text) return;
  const matches = entries.filter(
    (e) => e.type === "message" && e.message.role === message.role && unlabelledText(e) === text,
  );
  const blocks = chat.filter((block) =>
    message.role === "bashExecution"
      ? block.command === text
      : "messageId" in block && block.text === text,
  );
  if (blocks.length === matches.length) return blocks[matches.indexOf(entry)];
}

export async function reveal(
  ctx: ExtensionContext,
  id: string,
  toolCallId?: string,
): Promise<boolean> {
  try {
    const tui = renderer;
    if (tui?.mode !== "fullscreen") return false;
    const root = (tui as TUI & { layoutRoot?: Group }).layoutRoot;
    const view = root?.children.find(
      (block): block is ScrollView =>
        "primary" in block &&
        block.primary === true &&
        "scrollTo" in block &&
        typeof block.scrollTo === "function",
    );
    if (!view || typeof view.getContentWidth !== "function") return false;
    const document = view.children[0] as Group;
    const chat = document.children.at(-1) as Group;
    if (!Array.isArray(chat?.children)) return false;
    const target = locate(chat.children, ctx.sessionManager.buildContextEntries(), id, toolCallId);
    if (!target) return false;

    // After a switch or tree navigation, scrollTo would otherwise clamp the
    // offset to the previous transcript's height. Flush the new layout first.
    tui.renderNow();
    const width = view.getContentWidth(tui.terminal.columns);
    if (!Number.isSafeInteger(width) || width <= 0 || !view.viewportHeight) return false;
    let row = 0;
    for (const section of document.children.slice(0, -1)) row += section.render(width).length;
    for (const block of chat.children) {
      if (block === target) {
        if (!Number.isSafeInteger(row) || !block.render(width).length) return false;
        view.scrollTo(row);
        tui.requestRender();
        return true;
      }
      row += block.render(width).length;
    }
  } catch {
    // Pi does not expose a reveal API. A changed layout must not break search.
  }
  return false;
}
