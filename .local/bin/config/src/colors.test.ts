import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { repoDir } from "./lib/context.ts";

const read = (file: string) => readFileSync(join(repoDir, ".config", file), "utf8");

test("Noctalia terminal, GTK and Qt renders follow the selected palette", () => {
  const config = read("noctalia/config.toml");
  const palette = config.match(/^custom_palette = "([\w-]+)"/m)?.[1];
  const mode = config.match(/^mode = "(dark|light)"/m)?.[1];
  assert.ok(palette && mode);
  const { terminal, mSurface, mOnSurface } = JSON.parse(read(`noctalia/palettes/${palette}.json`))[
    mode
  ];
  const ansi = [...Object.values(terminal.normal), ...Object.values(terminal.bright)];
  assert.equal(ansi.length, 16);
  const kitty = read("kitty/themes/noctalia.conf");
  const ghostty = read("ghostty/themes/noctalia");
  const alacritty = read("alacritty/themes/noctalia.toml");
  const colors = (text: string) => text.match(/#[\da-f]{6}/gi);
  assert.deepEqual(colors(kitty.split("\n\n")[0]), ansi);
  assert.deepEqual(colors(ghostty.split("\nbackground")[0]), ansi);
  assert.deepEqual(colors(alacritty.split("[colors.normal]")[1].split("[colors.dim]")[0]), ansi);
  for (const key of ["background", "foreground"]) {
    for (const text of [kitty, ghostty, alacritty])
      assert.match(text, new RegExp(`^${key}\\s+(?:= '?)?${terminal[key]}`, "m"));
  }
  for (const version of [3, 4]) {
    const gtk = read(`gtk-${version}.0/noctalia.css`);
    assert.ok(gtk.includes(`@define-color window_bg_color ${mSurface};`));
    assert.ok(gtk.includes(`@define-color window_fg_color ${mOnSurface};`));
  }
  for (const version of [5, 6]) {
    const qt = read(`qt${version}ct/colors/noctalia.conf`);
    for (const group of ["active", "disabled", "inactive"]) {
      const row = colors(qt.split("\n").find((line) => line.startsWith(group + "_colors="))!);
      assert.equal(row?.[0], mOnSurface);
      assert.equal(row?.[9], mSurface);
    }
  }
});
