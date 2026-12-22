import { describe, expect, it } from "vitest";
import type { MediaItem, MediaMeta, Shot } from "../../src/types";
import { Eta, etaLabel, isSource, needsCheck, newCopies, splitReviewable } from "../../src/lib/reviewable.js";
import { parseJump } from "../../src/lib/jump.js";
import { clampPan, FIT, step, zoomAt } from "../../src/lib/zoom.js";

const item = (id: string, kind: MediaItem["kind"] = "video", local = true): MediaItem => ({ id, kind, paths: [`${id}.mov`], name: `${id}.mov`, shot: id, version: 1, label: "v1", size: 1, mtime: 0, local });
const shot = (...versions: MediaItem[]): Shot => ({ key: versions[0].id, name: versions[0].id, dir: "", versions });
const meta = { frames: 10 } as MediaMeta;

describe("the file review copies were made from", () => {
  const d = { paths: ["a.mov"], size: 5, mtime: 1000 };
  const from = (source: Partial<MediaMeta["source"]>, madeAt = 5000) => ({ source: { name: "a.mov", path: "a.mov", size: 5, ...source }, madeAt }) as MediaMeta;
  it("is the same path, size and date (sync apps round dates)", () => {
    expect(isSource(d, from({ mtime: 1900 }))).toBe(true);
    expect(isSource(d, from({ mtime: 9000 }))).toBe(false);
    expect(isSource(d, from({ mtime: 1000, path: "b.mov" }))).toBe(false);
    expect(isSource(d, from({ mtime: 1000, size: 6 }))).toBe(false);
  });
  it("for older copies, is a file no newer than they are", () => {
    expect(isSource(d, from({}))).toBe(true);
    expect(isSource(d, from({}, 500))).toBe(false);
  });
});

it("counts only new copies as waiting, not work on ones that already play", () => {
  const queue = ["video", "scrub", "wave", "color", "sequence"].map((kind, i) => ({ id: String(i), kind }));
  expect(newCopies(queue).map((j) => j.id)).toEqual(["0", "4"]);
});

describe("only reviewable files are listed", () => {
  const shots = [shot(item("a")), shot(item("b")), shot(item("c")), shot(item("d", "image")), shot(item("e", "video", false)), shot(item("f")), shot(item("g"))];
  it("hides unchecked local movies, leaves out sound-only, unreadable and failed ones", () => {
    const got = splitReviewable(shots, { a: meta }, { b: { id: "b", verdict: "no-picture" }, c: { id: "c", verdict: "unreadable", reason: "moov atom not found" }, g: { id: "g", verdict: "ok" } }, { f: { id: "f", state: "failed", error: "boom" } }, true);
    expect(got.shots.map((s) => s.key)).toEqual(["a", "d", "e", "g"]);
    expect(got.leftOut.map((l) => [l.item.id, l.why, l.reason])).toEqual([
      ["b", "no-picture", undefined],
      ["c", "unreadable", "moov atom not found"],
      ["f", "failed", "boom"]
    ]);
    expect(got.checking).toBe(0);
  });
  it("counts movies still being checked", () => {
    const got = splitReviewable([shot(item("x"), item("y"))], {}, {}, {}, true);
    expect(got.shots).toEqual([]);
    expect(got.checking).toBe(2);
    expect(splitReviewable([shot(item("x"))], {}, {}, {}, false).shots).toHaveLength(1);
  });
  it("a review copy beats any verdict", () => {
    expect(splitReviewable([shot(item("b"))], { b: meta }, { b: { id: "b", verdict: "no-picture" } }, {}, true).shots).toHaveLength(1);
  });
  it("needs a check only for local movies without a copy or verdict", () => {
    expect(needsCheck(item("a"), {}, {})).toBe(true);
    expect(needsCheck(item("a", "image"), {}, {})).toBe(false);
    expect(needsCheck(item("a", "video", false), {}, {})).toBe(false);
    expect(needsCheck(item("a"), { a: meta }, {})).toBe(false);
  });
});

describe("time left", () => {
  it("waits for a few seconds of progress, then extrapolates", () => {
    const e = new Eta();
    expect(e.update("a", 0.1, 0)).toBeUndefined();
    expect(e.update("a", 0.12, 1000)).toBeUndefined();
    expect(e.update("a", 0.2, 10_000)).toBeCloseTo(80, 5);
    expect(etaLabel(30)).toBe("under a minute left");
    expect(etaLabel(80)).toBe("about 1 min left");
    expect(etaLabel(5000)).toBe("about 1 h 23 min left");
    expect(etaLabel(undefined)).toBe("");
  });
});

describe("go to a frame or timecode", () => {
  const fps: [number, number] = [24, 1];
  it("reads frames, steps, seconds and timecode", () => {
    expect(parseJump("100", 0, 1000, fps)).toBe(99);
    expect(parseJump("+24", 10, 1000, fps)).toBe(34);
    expect(parseJump("-50", 10, 1000, fps)).toBe(0);
    expect(parseJump("2s", 0, 1000, fps)).toBe(48);
    expect(parseJump("00:00:01:12", 0, 1000, fps)).toBe(36);
    expect(parseJump("1:12", 0, 1000, fps)).toBe(36);
    expect(parseJump("01:00:01:00", 0, 1000, fps, "01:00:00:00")).toBe(24);
    expect(parseJump("99999", 0, 1000, fps)).toBe(999);
    expect(parseJump("hello", 0, 1000, fps)).toBeNull();
  });
});

describe("zoom", () => {
  it("steps and keeps the point under the pointer still", () => {
    expect(step(1, 1)).toBe(1.5);
    expect(step(2, -1)).toBe(1.5);
    expect(step(1, -1)).toBe(1);
    const z = zoomAt(FIT, 2, 100, 0, 1000, 500);
    // the point 100 px right of center stays put: 100 = x + 100*2
    expect(z.x + 100 * 2).toBeCloseTo(100, 5);
    expect(clampPan({ s: 2, x: 9999, y: -9999 }, 1000, 500)).toEqual({ s: 2, x: 500, y: -250 });
    expect(zoomAt(z, 0.5, 0, 0, 1000, 500)).toEqual(FIT);
  });
});
