import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import { merge, parseRound, reply, type Question } from "./questions.ts";
import { panel } from "./panel.ts";

const name = "grill-with-docs";
const skill = /^<skill name="grill-with-docs" /;
const instructions = `Only during the requested grill-with-docs interview: use read to load the grilling and domain-modeling SKILL.md files if not already loaded (Pi has no Skill tool). Follow both, including glossary and ADR updates. The terminal collects decisions across turns. Use this exact format for each ready question, including new questions unlocked by teammate results:
❓ **Q1** - **Title**: Full question and options

➡️ Recommended answer

---
Number each question. Put any commentary before the round. Don't repeat pending questions or treat silence as acceptance. Teammates should report facts to you; if they return questions in this format they are already queued. Wait for answers before resolving decisions.`;

function text(content: string | readonly { type: string; text?: string }[]) {
  return typeof content === "string"
    ? content
    : content
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n");
}

export default function (pi: ExtensionAPI) {
  let queue: Question[] = [];
  let screen: ReturnType<typeof panel> | undefined;
  let seen: string | undefined;
  let active = false;
  let paused = false;

  function status(ctx: ExtensionContext) {
    ctx.ui.setStatus(
      name,
      !active
        ? undefined
        : queue.length
          ? `Grill: ${queue.length} · /grill-answers`
          : "Grill · /grill-stop",
    );
  }

  function reset() {
    screen?.close();
    screen = undefined;
    queue = [];
    seen = undefined;
    paused = active = false;
  }

  // Read the persisted branch, not just the last assistant response: pi-team can
  // deliver several results and cause several runs before the agent settles.
  function sync(ctx: ExtensionContext) {
    const branch = ctx.sessionManager.getBranch();
    const cursor = branch.findLastIndex(
      (e) =>
        e.id === seen ||
        (e.type === "custom" && e.customType === name) ||
        (e.type === "message" && e.message.role === "user" && skill.test(text(e.message.content))),
    );
    if (cursor < 0) return status(ctx);
    const marker = branch[cursor];
    if (marker.type === "custom" && marker.customType === name && marker.data === "stop")
      return status(ctx);
    active = true;
    if (
      marker.type === "custom" &&
      marker.customType === name &&
      Array.isArray(marker.data) &&
      !queue.length
    ) {
      queue = structuredClone(marker.data);
      paused = true;
    }
    seen = branch.at(-1)?.id;
    for (const entry of branch.slice(cursor + 1)) {
      if (entry.type === "message" && entry.message.role === "assistant") {
        const m = entry.message;
        if (m.stopReason === "stop") merge(queue, parseRound(text(m.content), "Main"));
      } else if (
        entry.type === "custom_message" &&
        ["subagent-result", "subagent-message"].includes(entry.customType)
      ) {
        const body = stripVTControlCharacters(text(entry.content));
        const source = body.match(/^\[([^\n\]]+)\]/)?.[1] ?? "Teammate";
        merge(queue, parseRound(body, source));
      }
    }
    screen?.refresh();
    status(ctx);
  }

  async function show(ctx: ExtensionContext) {
    if (screen || !queue.length || ctx.mode !== "tui") return;
    const items = queue;
    paused = false;
    try {
      const send = await ctx.ui.custom<boolean>(
        (tui, theme, keys, done) => {
          screen = panel(items, tui, theme, keys, done);
          return screen;
        },
        {
          overlay: true,
          overlayOptions: { width: "100%" },
          blocked: { kind: "question", message: "Grill with docs" },
        },
      );
      if (items !== queue) return;
      // A result may already be persisted while its follow-up turn is running.
      screen = undefined;
      sync(ctx);
      if (send && items.some((q) => !q.answer)) {
        void show(ctx);
        return;
      }
      if (send) {
        const message = reply(items);
        pi.appendEntry(name, "sent");
        queue = [];
        pi.sendUserMessage(message, { deliverAs: "followUp" });
      } else {
        paused = true;
        pi.appendEntry(name, structuredClone(items));
      }
      status(ctx);
    } catch (err) {
      if (items === queue) screen = undefined;
      ctx.ui.notify(`Grill: ${err}`, "error");
    }
  }

  pi.on("before_agent_start", (event, ctx) => {
    if (ctx.mode !== "tui") return;
    if (event.messageType === "user" && skill.test(event.prompt)) {
      reset();
      active = true;
    }
    if (active) event.systemPromptOptions.promptGuidelines.push(instructions);
  });
  pi.on("turn_end", (event, ctx) => {
    if (screen && event.outcome === "completed") sync(ctx);
  });
  pi.on("agent_settled", (event, ctx) => {
    if (ctx.mode !== "tui" || !active || event.aborted) return;
    sync(ctx);
    // Never await the dialog here: teammate nudges need to start new turns.
    if (!paused) void show(ctx);
  });
  function restore(_event: unknown, ctx: ExtensionContext) {
    reset();
    if (ctx.mode === "tui") sync(ctx);
  }
  pi.on("session_start", restore);
  pi.on("session_tree", restore);
  pi.on("session_shutdown", reset);

  pi.registerCommand(name, {
    description: "Start a documented design interview: /grill-with-docs [topic]",
    async handler(args, ctx) {
      if (queue.length)
        return void ctx.ui.notify(
          "Use /grill-answers to resume or /grill-stop to discard this round.",
          "warning",
        );
      if (!ctx.isIdle())
        return void ctx.ui.notify("Start the interview when Pi is idle.", "warning");
      pi.sendUserMessage(`/skill:${name} ${args}`.trim(), { expandPromptTemplates: true });
    },
  });
  pi.registerCommand("grill-answers", {
    description: "Resume a paused interview round",
    async handler(_args, ctx) {
      if (!queue.length) return void ctx.ui.notify("No pending questions.", "info");
      await show(ctx);
    },
  });
  pi.registerCommand("grill-stop", {
    description: "End the interview UI and discard pending answers",
    async handler(_args, ctx) {
      if (queue.length && !(await ctx.ui.confirm("End interview?", "Discard all pending answers?")))
        return;
      reset();
      pi.appendEntry(name, "stop");
      status(ctx);
    },
  });
}
