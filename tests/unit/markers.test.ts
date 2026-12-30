import { describe, expect, it } from "vitest";
import type { MediaItem, MediaMeta, Shot } from "../../src/types";
import { avidMarkers, cutFor, fileUrl, markersOf, plainLine, premiereMarkers, resolveMarkers } from "../../src/lib/markers.js";
import { newSecret, signEvent } from "../../src/lib/events.js";
import { parseJump } from "../../src/lib/jump.js";
import { reduce } from "../../src/lib/state.js";
import { parseTimecode, timecodeAt } from "../../src/lib/timecode.js";

const [maya, sam] = [newSecret(), newSecret()];
const item = (id: string, label: string) => ({ id, label, kind: "video", paths: [`cuts/${label}.mov`] }) as unknown as MediaItem;
const [v1, v2] = [item("a", "v01"), item("b", "v02")];
const shot = { key: "ep", name: "Ep 101", versions: [v1, v2] } as unknown as Shot;
const meta = (more: Partial<MediaMeta> = {}) => ({ kind: "video", frames: 2000, fps: [24000, 1001], width: 1920, height: 1080, timecode: "01:00:00:00", ...more }) as MediaMeta;
const metas = { a: meta(), b: meta() };
const note = (who: string, name: string, at: number, media: string, frame: number, text: string, frameEnd?: number) => signEvent({ kind: "note", media, frame, frameEnd, text, drawing: [] }, who, name, at);

const done = note(maya, "Maya", 5, "b", 300, "Title is late");
const asked = note(maya, "Maya", 1, "b", 100, "Trim this\nby a beat", 147);
const state = reduce([
  asked,
  signEvent({ kind: "reply", target: asked.id, text: "Which side?" }, sam, "Sam", 9),
  note(sam, "Sam", 2, "b", 120, "Café — too loud | here"),
  note(maya, "Maya", 3, "b", 120, "Agreed"),
  note(sam, "Sam", 4, "a", 50, "Old one"),
  done,
  signEvent({ kind: "resolve", target: done.id }, sam, "Sam", 10)
]);
const cut = (o = {}) => cutFor(shot, v2, state, metas, { resolved: false, carry: true, ...o })!;

describe("notes as markers", () => {
  it("takes open notes, those left on earlier versions, and puts notes on one frame together", () => {
    expect(markersOf(cut()).map((m) => [m.frame, m.length, m.name, m.text])).toEqual([
      [50, 1, "Sam", "Old one (from v01)"],
      [100, 48, "Maya", "Trim this\nby a beat / Sam: Which side?"],
      [120, 1, "Sam, Maya", "Sam: Café — too loud | here / Maya: Agreed"]
    ]);
    expect(markersOf(cut({ carry: false }))).toHaveLength(2);
    expect(markersOf(cut({ resolved: true })).at(-1)).toMatchObject({ frame: 300, text: "Title is late (resolved)", done: true });
    expect(cutFor(shot, v2, state, { b: meta({ kind: "image" }) }, { resolved: false, carry: true })).toBeNull();
  });

  it("writes Avid's six columns, and never lets a range run into the next marker", () => {
    expect(avidMarkers(cut(), "01:00:00:00").split("\n")).toEqual([
      "Sam\t01:00:02:02\tV1\tred\tOld one (from v01)\t1",
      "Maya\t01:00:04:04\tV1\tred\tTrim this by a beat / Sam: Which side? (until 01:00:06:03)\t20",
      "Sam, Maya\t01:00:05:00\tV1\tred\tSam: Cafe - too loud | here / Maya: Agreed\t1",
      ""
    ]);
  });

  it("writes an EDL Resolve can split at its bars", () => {
    const edl = resolveMarkers(cut(), "Ep 101 v02", "01:00:00:00");
    expect(edl.startsWith("TITLE: Ep 101 v02\nFCM: NON-DROP FRAME\n\n001  001      V     C        01:00:02:02 01:00:02:03 01:00:02:02 01:00:02:03  \n |C:ResolveColorBlue |M:Sam: Old one (from v01) |D:1\n\n002  001")).toBe(true);
    expect(edl).toContain("|D:48");
    expect(edl).toContain("|M:Sam: Cafe - too loud / here / Maya: Agreed |D:1");
    expect(edl).toMatch(/^[\n\x20-\x7e]*$/);
  });

  it("writes a sequence for Premiere, with frames from its start and any letters", () => {
    const out = premiereMarkers(cut(), "R&D <1>", "01:00:00:00", "/Volumes/My Drive/cuts/v02.mov");
    expect(out).toContain("<name>R&amp;D &lt;1&gt;</name>");
    expect(out).toContain("<timebase>24</timebase><ntsc>TRUE</ntsc>");
    expect(out).toContain("<frame>86400</frame>");
    expect(out).toContain("<in>100</in><out>148</out>");
    expect(out).toContain("<in>50</in><out>-1</out>");
    expect(out).toContain("Café — too loud");
    expect(out).toContain("file://localhost/Volumes/My%20Drive/cuts/v02.mov");
    expect(fileUrl("C:\\Cuts\\a b.mov")).toBe("file://localhost/C%3A/Cuts/a%20b.mov");
  });

  it("keeps drop-frame and non-drop apart at 29.97", () => {
    const fps: [number, number] = [30000, 1001];
    const at = (start: string) => {
      const c = { ...cut(), meta: meta({ fps }) };
      return [avidMarkers(c, start).split("\t")[1], resolveMarkers(c, "x", start).split("\n")[1]];
    };
    expect(at("01:00:00;00")).toEqual(["01:00:01;20", "FCM: DROP FRAME"]);
    expect(at("01:00:00:00")).toEqual(["01:00:01:20", "FCM: NON-DROP FRAME"]);
    // A non-drop file's own timecode used to come out 3.6 seconds early.
    expect(timecodeAt(0, fps, "01:00:00:00")).toBe("01:00:00:00");
    expect(timecodeAt(1800, fps, "01:00:00;00")).toBe("01:01:00;02");
    expect(parseTimecode("01:00:00;00", fps)).toBe(107892);
    expect(parseJump("01:00:10:00", 0, 9000, fps, "01:00:00:00")).toBe(300);
    expect(parseJump("01:00:10:00", 0, 9000, fps, "01:00:00;00")).toBe(300);
    expect(parseJump("1:00:02", 0, 9000, fps)).toBe(1800);
  });

  it("folds accents, and leaves other scripts alone", () => {
    expect(plainLine("Zoë’s\t“straße”…\r\nœuvre 日本")).toBe("Zoe's \"strasse\"... oeuvre 日本");
  });
});
