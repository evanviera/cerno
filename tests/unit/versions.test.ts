import { describe, expect, it } from "vitest";
import type { FileEntry, Shot } from "../../src/types";
import { groupFiles } from "../../src/lib/shots.js";
import { readName } from "../../src/lib/names.js";
import { newSecret, signEvent, type EventBody } from "../../src/lib/events.js";
import { reduce } from "../../src/lib/state.js";
import { alike, automatic, combine, keepApart, separate, setNumber } from "../../src/lib/corrections.js";
import { groupVersions, parseNumber, trailKey, type Fixes } from "../../src/lib/versions.js";

/** Files given as { path: seconds }; the size stands in for the bytes. */
function group(list: Record<string, number | null>, opts: { ids?: Record<string, string>; sizes?: Record<string, number>; fixes?: Fixes } = {}) {
  const paths = Object.keys(list);
  const files: FileEntry[] = paths.map((path, i) => ({ path, size: opts.sizes?.[path] ?? 1000 + i, mtime: 1000 + i, local: true }));
  const ids = Object.fromEntries(paths.map((p, i) => [p, opts.ids?.[p] ?? `id${i}`]));
  const seconds = Object.fromEntries(paths.flatMap((p) => (list[p] === null ? [] : [[ids[p], list[p]!]])));
  return groupVersions(groupFiles(files), ids, seconds, opts.fixes);
}
const shape = (shots: Shot[]) => Object.fromEntries(shots.map((s) => [s.name, s.versions.map((v) => v.label)]));

describe("reading names", () => {
  it("finds the shot, the version and the notes around it", () => {
    expect(readName("sh010_comp_v003")).toMatchObject({ base: "sh010_comp", version: [3], digits: 3 });
    expect(readName("sh010_comp")).toMatchObject({ base: "sh010_comp", version: [] });
    expect(readName("sh010_comp_v003_review")).toMatchObject({ base: "sh010_comp", version: [3], part: [] });
    expect(readName("v002_sh010")).toMatchObject({ base: "sh010", version: [2] });
    expect(readName("Cut_20261215_v4")).toMatchObject({ base: "Cut", version: [4], date: "20261215" });
    expect(readName("Cut 261215 v4")).toMatchObject({ base: "Cut", version: [4] });
    expect(readName("sh010v003")).toMatchObject({ base: "sh010", version: [3] });
    expect(readName("sh010_v003b")).toMatchObject({ version: [3, 2], letter: "b" });
    expect(readName("sh010_fx_v003.3")).toMatchObject({ base: "sh010_fx", version: [3, 3] });
    expect(readName("sh010_comp_final_v003")).toMatchObject({ base: "sh010_comp", status: "final", version: [3] });
    expect(readName("Promo_30sec_FINAL_422_2K").base).toBe("Promo_30sec");
    expect(readName("seq_311_001_s0070_comp").key).toEqual(readName("seq311_001_s0070_comp").key);
  });
  it("tells a reel or a scene from a remark, and reads forms of the same cut", () => {
    expect(readName("Cut_2026-12-07_v70_COMP_ANIM_1920x1080_Reel_03_06_h264")).toMatchObject({ base: "Cut", partText: "Reel 03", version: [70, 6] });
    expect(readName("Cut_v70_COMP_Reel_01_v09_MOV")).toMatchObject({ partText: "Reel 01", version: [70, 9] });
    expect(readName("Cut_v68_h264_02_No_Sub_1")).toMatchObject({ part: [], version: [68, 2, 1], variant: "No Sub" });
    expect(readName("Cut_v64_ROUGH_LGT_ZH-CN_SUB")).toMatchObject({ part: [], variant: "ZH-CN SUB" });
    expect(readName("Cut_v56_RoughLighting_Harbor_NoMusic")).toMatchObject({ partText: "Harbor", variant: "No Music" });
  });
});

describe("versions of one shot, or different things", () => {
  it("follows a shot through delivery folders, however the name is punctuated", () => {
    const { shots } = group({
      "comp/2026-12-18/LMP_seq310_040_s0070_comp.v001.mp4": 3,
      "comp/2026-12-21/LMP_seq310_040_s0070_comp_v002.mp4": 3,
      "comp/2026-12-21/LMP_seq310_040_s0080_comp_v002.mp4": 3
    });
    expect(shape(shots)).toEqual({ LMP_seq310_040_s0070_comp: ["v001", "v002"], LMP_seq310_040_s0080_comp: ["v002"] });
  });
  it("keeps the same name apart when the folders name different shots, episodes or departments", () => {
    expect(group({ "sh010/comp_v001.mov": 3, "sh020/comp_v002.mov": 3 }).shots).toHaveLength(2);
    expect(group({ "a/sh010_ani_v001.mov": 3, "a/sh010_animation_v002.mov": 3 }).shots).toHaveLength(1);
    expect(group({ "sh010/v001/comp.mov": 3, "sh010/v002/comp.mov": 3 }).shots).toHaveLength(1);
    expect(group({ "ep101/sh010_comp_v001.mov": 3, "ep102/sh010_comp_v002.mov": 3 }).shots).toHaveLength(2);
    expect(group({ "sh010/anim/sh010_v001.mov": 3, "sh010/comp/sh010_v001.mov": 3 }).shots).toHaveLength(2);
    expect(group({ "seq310/s0070/seq310_s0070_comp_v001.mov": 3, "dailies/batch 012/seq310_s0070_comp_v002.mov": 3 }).shots).toHaveLength(1);
  });
  it("sorts a feature's cuts, reels, scenes and clips", () => {
    const f = "Lamplight_Feature_Master";
    const { shots, maybe } = group({
      [`2026-08-28/${f}_2026-08-28_v55.mp4`]: 5400,
      [`2026-08-28/${f}_2026-08-26_v55_ENDING_B.mp4`]: 170,
      [`2026-08-28/${f}_2026-08-26_v55_ENDING_C.mp4`]: 172,
      [`2026-09-01/${f}_2026-08-18_v56_RoughLighting_NightMarket.mp4`]: 530,
      [`2026-09-01/${f}_2026-08-18_v56_RoughLighting_NightMarket_NoMusic.mp4`]: 530,
      [`2026-12-15/${f}_2026-12-14_v69_COMP_ANIM_1920x1080_Reel_02_07_OldMill_Ref_h264.mp4`]: 103,
      [`2026-12-07/${f}_2026-12-02_v70_COMP_ANIM_1920x1080_Reel_03_05_MOV.mov`]: 1500,
      [`2026-12-07/${f}_2026-12-07_v70_COMP_ANIM_1920x1080_Reel_03_06_h264.mp4`]: 1490,
      [`2026-12-15/${f}_2026-12-15_v70_COMP_1920x1080_Reel_01_v09_h264.mp4`]: 1440,
      [`2026-12-15/${f}_2026-12-15_v71_COMP_1920x1080_h264.mp4`]: 5800,
      [`2026-12-17/${f}_2026-12-14_v71_COMP_ANIM_2048x858_REF.mp4`]: 58
    });
    expect(shape(shots)).toEqual({
      [f]: ["v55", "v71"],
      [`${f} · ENDING B`]: ["v55"],
      [`${f} · ENDING C`]: ["v55"],
      [`${f} · NightMarket`]: ["v56", "v56 No Music"],
      [`${f} · Reel 02 OldMill`]: ["v69.7"],
      [`${f} · Reel 03`]: ["v70.5", "v70.6"],
      [`${f} · Reel 01`]: ["v70.9"],
      [`${f} · clip`]: ["v71"]
    });
    expect(maybe).toEqual([]);
  });
  it("says which folder when two shots have the same name", () => {
    expect(shape(group({ "ep101/2026-12-18/sh010_comp_v001.mov": 3, "ep102/2026-12-19/sh010_comp_v002.mov": 3, "ep102/sh020_comp_v001.mov": 3 }).shots)).toEqual({
      "sh010_comp · ep101": ["v001"],
      "sh010_comp · ep102": ["v002"],
      sh020_comp: ["v001"]
    });
    const [s] = group({ "sh010/comp_v001.mov": 3, "sh020/comp_v002.mov": 3 }).shots;
    expect(s).toMatchObject({ name: "comp · sh010", base: "comp", part: "sh010" });
  });
  it("takes a remark on a version as a version, by its length", () => {
    const names = (s: (number | null)[]) => ({ "a/sh010_v001.mov": s[0], "a/sh010_v002_warmer.mov": s[1], "a/sh010_v003_fixhand.mov": s[2] });
    expect(shape(group(names([4, 4, 5])).shots)).toEqual({ sh010: ["v001", "v002", "v003"] });
    // No lengths yet: kept apart, and asked about.
    const unsure = group(names([4, null, 4]));
    expect(unsure.shots.map((s) => s.name)).toEqual(["sh010", "sh010 · warmer"]);
    expect(unsure.maybe).toEqual([{ a: unsure.shots[0].key, b: unsure.shots[1].key }]);
    // Far too long to be the same shot.
    expect(group(names([4, 90, 4])).shots).toHaveLength(2);
  });
  it("lists the same file once, and says where else it is", () => {
    const list = { "x/LMP_s0060_comp.v003.mp4": 3, "x/LMP_s0060_comp_v003.mp4": 3, "to client/LMP_s0060_comp_v003.mp4": 3, "to client/LMP_s0070_comp_v001.mp4": 3 };
    const { shots } = group(list, {
      ids: { "x/LMP_s0060_comp.v003.mp4": "same", "x/LMP_s0060_comp_v003.mp4": "same", "to client/LMP_s0060_comp_v003.mp4": "same", "to client/LMP_s0070_comp_v001.mp4": "same" }
    });
    // s0070 has the same bytes (a slate, say) but its name says it's another shot.
    expect(shape(shots)).toEqual({ LMP_s0060_comp: ["v003"], LMP_s0070_comp: ["v001"] });
    expect(shots.find((s) => s.name === "LMP_s0060_comp")!.versions[0].copies).toHaveLength(2);
  });
  it("puts files with no number where they belong", () => {
    expect(shape(group({ "a/sh010_comp.mov": 3, "a/sh010_comp_v002.mov": 3, "a/sh010_comp_approved.mov": 3 }).shots)).toEqual({ sh010_comp: ["v1", "v002", "Approved"] });
    expect(shape(group({ "a/Trailer_240624_FINAL.mp4": 60, "a/Trailer_240628_FINAL.mp4": 61 }).shots)).toEqual({ Trailer: ["Final Jun 24", "Final Jun 28"] });
    expect(group({ "a/Screen Recording 2026-12-15 at 10.22.33.mov": 60, "a/Screen Recording 2026-12-15 at 11.02.10.mov": 60 }).shots).toHaveLength(2);
    expect(group({ "a/clip_001.mov": 3, "a/clip_002.mov": 3 }).shots).toHaveLength(2);
  });
  it("gives every version its own label", () => {
    const [s] = group({ "a/Cut_v02.mov": 60, "a/Cut_v02.mp4": 60, "b/Cut_2026-12-01_v02.mp4": 60, "a/Cut_v01.mp4": 60 }).shots;
    expect(new Set(s.versions.map((v) => v.label)).size).toBe(s.versions.length);
  });
  it("doesn't take versions or numbered stills for a sequence", () => {
    const stills = (names: string[]) => groupFiles(names.map((path) => ({ path, size: 1, mtime: 1, local: true })));
    expect(stills(["a/key_v001.png", "a/key_v002.png", "a/key_v003.png"]).map((d) => d.kind)).toEqual(["image", "image", "image"]);
    expect(stills(["a/sh_010.png", "a/sh_020.png", "a/sh_030.png"])).toHaveLength(3);
    expect(stills(["a/concept_01.png", "a/concept_02.png", "a/concept_03.png"])).toHaveLength(3);
    expect(stills(["a/comp.1001.exr", "a/comp.1002.exr", "a/comp.1003.exr"]).map((d) => d.kind)).toEqual(["sequence"]);
  });
  it("names a sequence in a version folder after its shot", () => {
    const frames = (dir: string, stem: string) => Object.fromEntries([1001, 1002, 1003].map((n) => [`${dir}/${stem}.${n}.exr`, null]));
    const { shots } = group({ ...frames("sh020/v003", "comp"), ...frames("sh020/v004", "comp"), ...frames("sh020/v004", "matte") });
    expect(shape(shots)).toEqual({ sh020_comp: ["v003", "v004"], sh020_matte: ["v004"] });
  });
});

describe("corrections", () => {
  const list = { "a/sh010_anim_v001.mov": 3, "a/sh010_performance_v002.mov": 3 };
  const fix = (shot: string, name = "") => ({ shot, name, by: "Evan", at: 1 });
  it("combine two names, and later versions follow", () => {
    const [x, y] = group(list).shots;
    expect(x.key).not.toBe(y.key);
    const fixes: Fixes = { groups: new Map([x, y].map((s) => [trailKey(s.versions[0].trail!), fix(x.key, x.name)])), numbers: new Map() };
    const { shots } = group({ ...list, "b/sh010_performance_v003.mov": 3 }, { fixes });
    expect(shape(shots)).toEqual({ [x.name]: ["v001", "v002", "v003"] });
    expect(shots[0].versions[1].fixedBy).toBe("Evan");
  });
  it("one file's own correction beats its name's", () => {
    const fixes: Fixes = { groups: new Map([["id1", fix("own:1", "the odd one")]]), numbers: new Map() };
    const { shots } = group({ "a/sh010_v001.mov": 3, "a/sh010_v002.mov": 3, "a/sh010_v003.mov": 3 }, { fixes });
    expect(shape(shots)).toEqual({ sh010: ["v001", "v003"], "the odd one": ["v002"] });
  });
  it("a typed number wins, and an answered question isn't asked again", () => {
    const fixes: Fixes = { groups: new Map(), numbers: new Map([["id0", "5"]]) };
    expect(shape(group({ "a/sh010_v001.mov": 3, "a/sh010_v002.mov": 3 }, { fixes }).shots)).toEqual({ sh010: ["v002", "v005"] });
    expect(parseNumber("v12.2")).toEqual([12, 2]);
    expect(parseNumber("latest")).toEqual([]);
    const open = group({ "a/sh010_v001.mov": null, "a/sh010_v002_warmer.mov": null });
    const b = open.shots.find((s) => s.key === open.maybe[0].b)!;
    const answered: Fixes = { groups: new Map([[trailKey(b.versions[0].trail!), fix(b.key, b.name)]]), numbers: new Map() };
    expect(group({ "a/sh010_v001.mov": null, "a/sh010_v002_warmer.mov": null }, { fixes: answered }).maybe).toEqual([]);
  });
});

describe("corrections, as events in the folder", () => {
  const list: Record<string, number | null> = { "a/sh010_anim_v001.mov": 3, "a/sh010_anim_v002.mov": 3, "a/sh010_performance_v003.mov": 3, "a/sh020_anim_v001.mov": 3 };
  /** Applies corrections one after the other, the way the app does: sign, reduce, group again. */
  function desk(files = list) {
    const key = newSecret();
    const events: ReturnType<typeof signEvent>[] = [];
    const now = (more: Record<string, number | null> = {}) => group({ ...files, ...more }, { fixes: reduce(events).fixes });
    return {
      now,
      do(bodies: EventBody[]) {
        for (const b of bodies) events.push(signEvent(b, key, "Evan", events.length + 1));
        return now().shots;
      }
    };
  }
  const find = (shots: Shot[], name: string) => shots.find((s) => s.name === name)!;

  it("combine, then back to automatic", () => {
    const d = desk();
    const before = d.now().shots;
    let shots = d.do(combine(find(before, "sh010_anim"), find(before, "sh010_performance")));
    expect(shape(shots)).toEqual({ sh010_anim: ["v001", "v002", "v003"], sh020_anim: ["v001"] });
    const s = find(shots, "sh010_anim");
    // Only the file someone moved says so.
    expect(s.versions.map((v) => v.fixedBy)).toEqual([undefined, undefined, "Evan"]);
    expect(s.fixed).toBe(true);
    expect(shape(d.now({ "b/sh010_performance_v004.mov": 3, "b/sh010_anim_v005.mov": 3 }).shots).sh010_anim).toEqual(["v001", "v002", "v003", "v004", "v005"]);
    shots = d.do(automatic(s));
    expect(shape(shots)).toEqual(shape(before));
    expect(shots.every((x) => !x.fixed)).toBe(true);
  });
  it("separate one of several files named alike: only that one goes", () => {
    const d = desk();
    const s = find(d.now().shots, "sh010_anim");
    d.do(separate(s, s.versions[1]));
    expect(shape(d.now({ "b/sh010_anim_v003.mov": 3 }).shots)).toMatchObject({ sh010_anim: ["v001", "v003"], sh010_anim_v002: ["v002"] });
  });
  it("separate a remark: later ones with that name go with it, the rest stay", () => {
    const d = desk({ "a/sh010_v001.mov": 3, "a/sh010_v002.mov": 3, "a/sh010_v003_dream.mov": 3 });
    const [s] = d.now().shots;
    expect(s.versions).toHaveLength(3);
    d.do(separate(s, s.versions[2]));
    expect(shape(d.now({ "b/sh010_v004.mov": 3, "b/sh010_v005_dream.mov": 3 }).shots)).toEqual({ sh010: ["v001", "v002", "v004"], "sh010 · dream": ["v003", "v005"] });
    // Taking out the plain file leaves the remark where it was.
    const e = desk({ "a/sh010_v001.mov": 3, "a/sh010_v002_warmer.mov": 3 });
    const [t] = e.now().shots;
    expect(shape(e.do(separate(t, t.versions[0])))).toEqual({ sh010_v001: ["v001"], sh010: ["v002"] });
  });
  it("undo a separation by combining again", () => {
    const d = desk();
    const s = find(d.now().shots, "sh010_anim");
    const apart = d.do(separate(s, s.versions[1]));
    const back = d.do(combine(find(apart, "sh010_anim"), find(apart, "sh010_anim_v002")));
    expect(shape(back)).toMatchObject({ sh010_anim: ["v001", "v002"] });
  });
  it("answer a question once", () => {
    const files = { "a/sh010_v001.mov": null, "a/sh010_v002_warmer.mov": null };
    const pair = (d: ReturnType<typeof desk>) => {
      const { shots, maybe } = d.now();
      return [shots.find((s) => s.key === maybe[0].a)!, shots.find((s) => s.key === maybe[0].b)!] as const;
    };
    const yes = desk(files);
    expect(yes.do(combine(...pair(yes)))).toHaveLength(1);
    expect(yes.now().maybe).toEqual([]);
    const no = desk(files);
    expect(no.do(keepApart(pair(no)[1]))).toHaveLength(2);
    expect(no.now().maybe).toEqual([]);
  });
  it("set a number, and take it back", () => {
    const d = desk();
    const v = find(d.now().shots, "sh010_anim").versions[0];
    expect(shape(d.do(setNumber(v, "v7"))).sh010_anim).toEqual(["v002", "v007"]);
    expect(shape(d.do(setNumber(v, ""))).sh010_anim).toEqual(["v001", "v002"]);
  });
  it("setting a number leaves a combined shot combined", () => {
    const d = desk();
    const before = d.now().shots;
    const [s] = d.do(combine(find(before, "sh010_anim"), find(before, "sh010_performance"))).filter((x) => x.name === "sh010_anim");
    expect(shape(d.do(setNumber(s.versions[2], "9"))).sh010_anim).toEqual(["v001", "v002", "v009"]);
    expect(shape(d.do(setNumber(s.versions[2], ""))).sh010_anim).toEqual(["v001", "v002", "v003"]);
  });
  it("offers the shots most alike first", () => {
    const { shots } = desk().now();
    expect(alike(find(shots, "sh010_anim"), shots)[0].shot.name).toBe("sh010_performance");
  });
});
