import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { messages } from "./messages.ts";

export default function whimsical(pi: ExtensionAPI) {
  let remaining: string[] = [];
  let previous: string | undefined;

  pi.on("turn_start", (_event, ctx) => {
    if (!ctx.hasUI) return;
    if (!remaining.length) remaining = [...messages];

    // Draw without replacement, including across the reshuffle boundary.
    let index = Math.floor(Math.random() * remaining.length);
    if (remaining[index] === previous) index = (index + 1) % remaining.length;
    previous = remaining.splice(index, 1)[0]!;
    ctx.ui.setWorkingMessage(`${previous}...`);
  });

  pi.on("turn_end", (_event, ctx) => {
    if (ctx.hasUI) ctx.ui.setWorkingMessage();
  });
}
