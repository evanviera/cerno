import { expect, test } from "vitest";
import { buildShots } from "../../src/lib/shots.js";
import { everyFile, shortNames } from "../../src/lib/stacks.js";

const file = (path: string, size = 1) => ({ path, size, mtime: 1, local: true });

test("short names stay whole; long ones start where they differ, at a word or a whole date", () => {
  expect(shortNames(["sh010_anim_v001.mov", "sh010_anim_v002.mov"])).toEqual(["sh010_anim_v001.mov", "sh010_anim_v002.mov"]);
  expect(shortNames(["Lamplight_Feature_DialogueLed_2026-12-14_v069_ROUGH.mov", "Lamplight_Feature_DialogueLed_2026-12-15_v070_COMP.mov"])).toEqual(["…2026-12-14_v069_ROUGH.mov", "…2026-12-15_v070_COMP.mov"]);
});

test("one long name is left alone, and so are two alike", () => {
  const long = "Lamplight_Feature_DialogueLed_Master_v069.mov";
  expect(shortNames([long])).toEqual([long]);
  expect(shortNames([long, long])).toEqual([long, long]);
});

test("every file is listed once by folder, copies too, whatever is stacked", () => {
  const files = [file("b/sh010_anim_v002.mov"), file("a/sh010_anim_v001.mov"), file("c/sh010_anim_v002.mov"), file("a/sh020_anim_v001.mov")];
  const ids = { "b/sh010_anim_v002.mov": "two", "c/sh010_anim_v002.mov": "two", "a/sh010_anim_v001.mov": "one", "a/sh020_anim_v001.mov": "other" };
  const rows = everyFile(buildShots(files, ids));
  expect(rows.map((r) => r.path)).toEqual(files.map((f) => f.path).sort());
  expect(rows.filter((r) => r.copy)).toHaveLength(1);
});
