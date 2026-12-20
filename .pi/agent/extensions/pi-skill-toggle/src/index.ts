import type { ExtensionAPI, ExtensionCommandContext, Skill } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { readModes, saveModes, skillId } from "./files.ts";

type Row = { skill: Skill; id: string; manual: boolean };
const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

function choose(ctx: ExtensionCommandContext, rows: Row[]) {
  return ctx.ui.custom<Row[]>(
    (tui, theme, keys, done) => {
      const pending = new Set<Row>();
      let query = "";
      let index = 0;
      let results = rows;
      return {
        invalidate() {},
        handleInput(data) {
          if (keys.matches(data, "tui.select.cancel") || matchesKey(data, Key.ctrl("c")))
            return done([]);
          if (matchesKey(data, Key.ctrl("s"))) return done([...pending]);
          const current = results[index];
          if (matchesKey(data, Key.space)) {
            if (current) {
              if (pending.has(current)) pending.delete(current);
              else pending.add(current);
            }
          } else if (keys.matches(data, "tui.select.up")) {
            index = index > 0 ? index - 1 : Math.max(0, results.length - 1);
          } else if (keys.matches(data, "tui.select.down")) {
            index = index + 1 < results.length ? index + 1 : 0;
          } else {
            if (matchesKey(data, Key.backspace)) query = Array.from(query).slice(0, -1).join("");
            else if (/^[\p{L}\p{N}_.-]+$/u.test(data)) query += data;
            else return;
            results = rows.filter(({ skill }) =>
              skill.name.toLowerCase().includes(query.toLowerCase()),
            );
            index = 0;
          }
          tui.requestRender();
        },
        render(width) {
          const count = Math.max(1, Math.min(18, tui.terminal.rows - 9));
          const start = Math.max(
            0,
            Math.min(index - Math.floor(count / 2), results.length - count),
          );
          const current = results[index];
          const lines = [
            theme.fg(
              "accent",
              theme.bold(` Pi skills   ${results.length} matches   ${pending.size} pending`),
            ),
            ` Filter: ${query || theme.fg("dim", "type to search")}`,
          ];
          for (const row of results.slice(start, start + count)) {
            const changed = pending.has(row);
            const manual = row.manual !== changed;
            const mode = manual ? "manual" : "auto  ";
            const label = `${row === current ? "›" : " "} ${changed ? "*" : " "} ${mode}  ${clean(row.skill.name)}`;
            lines.push(
              theme.fg(row === current ? "accent" : changed ? "warning" : "text", label) +
                theme.fg("dim", `  ${row.skill.sourceInfo.scope}`),
            );
          }
          if (!current) lines.push(" No matching skills");
          lines.push(theme.fg("muted", " " + clean(current?.skill.description ?? "")));
          lines.push(theme.fg("dim", " " + clean(current?.id ?? "")));
          lines.push(
            theme.fg("accent", " Space toggle · Ctrl+S save for Pi only · Esc cancel · ↑↓ move"),
          );
          const inner = Math.max(0, width - 2);
          const edge = theme.fg("dim", "─".repeat(inner));
          return [
            `╭${edge}╮`,
            ...lines.map((line) => {
              const clipped = truncateToWidth(line, inner);
              return `│${clipped}${" ".repeat(Math.max(0, inner - visibleWidth(clipped)))}│`;
            }),
            `╰${edge}╯`,
          ].map((line) => truncateToWidth(line, width));
        },
      };
    },
    {
      overlay: true,
      overlayOptions: { width: "92%" },
      blocked: { kind: "question", message: "Toggle skills" },
    },
  );
}

export default function skillToggle(pi: ExtensionAPI) {
  // Change only Pi's per-run prompt. The skill registry and /skill:name stay intact.
  pi.on("before_agent_start", async ({ systemPromptOptions }, ctx) => {
    try {
      const modes = await readModes();
      if (!modes.size) return;
      systemPromptOptions.skills = systemPromptOptions.skills.map((skill) => {
        const manual = modes.get(skillId(skill.filePath));
        return manual === undefined ? skill : { ...skill, disableModelInvocation: manual };
      });
    } catch (error) {
      ctx.ui.notify(`Cannot read Pi skill overrides; using skill defaults. ${error}`, "warning");
    }
  });

  pi.registerCommand("toggle-skills", {
    description: "Switch loaded skills between automatic and manual-only invocation",
    async handler(_args, ctx) {
      if (ctx.mode !== "tui")
        return ctx.ui.notify("/toggle-skills requires interactive Pi", "error");
      // Pi already resolves configured paths, project trust, name collisions and manual-only skills.
      const skills = ctx.getSystemPromptOptions().skills ?? [];
      if (!skills.length) return ctx.ui.notify("No skills loaded", "info");
      const modes = await readModes();
      const rows = skills.map((skill) => {
        const id = skillId(skill.filePath);
        return { skill, id, manual: modes.get(id) ?? skill.disableModelInvocation };
      });
      rows.sort((a, b) => a.skill.name.localeCompare(b.skill.name));
      const selected = await choose(ctx, rows);
      if (!selected.length) return;
      const changes = new Map<string, boolean | undefined>();
      for (const { skill, id, manual } of selected) {
        // Returning to the source default removes the override.
        changes.set(id, !manual === skill.disableModelInvocation ? undefined : !manual);
      }
      await saveModes(changes);
      ctx.ui.notify(
        `Saved for Pi only: ${selected.map((row) => clean(row.skill.name)).join(", ")}`,
        "info",
      );
    },
  });
}
