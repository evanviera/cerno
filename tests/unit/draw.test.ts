import { describe, expect, it } from "vitest";
import type { Stroke } from "../../src/types";
import type { Note } from "../../src/lib/state";
import { hitsStroke, moveStroke, strokeAt, strokesAcross } from "../../src/lib/draw.js";
import { drawingsAt, ghostsAt, HOLD_NEXT } from "../../src/lib/state.js";

const stroke = (tool: Stroke["tool"], points: [number, number][], text?: string): Stroke => ({ tool, color: "#fff", width: 0.004, points, text });
const line = stroke("line", [
  [0.2, 0.2],
  [0.8, 0.2]
]);
const note = (id: string, frame: number, frameEnd?: number, drawing: Stroke[] = [line]): Note => ({
  id,
  media: "m",
  frame,
  frameEnd,
  text: "",
  drawing,
  by: "a",
  name: "A",
  at: 0,
  resolved: null,
  replies: []
});

describe("picking a stroke", () => {
  const [w, h] = [1000, 500];
  it("finds it on the line, not inside the shape", () => {
    expect(hitsStroke(line, 0.5, 0.21, w, h)).toBe(true);
    expect(hitsStroke(line, 0.5, 0.3, w, h)).toBe(false);
    const box = stroke("rect", [
      [0.2, 0.2],
      [0.8, 0.8]
    ]);
    expect(hitsStroke(box, 0.2, 0.5, w, h)).toBe(true);
    expect(hitsStroke(box, 0.5, 0.5, w, h)).toBe(false);
    const circle = { ...box, tool: "ellipse" as const };
    expect(hitsStroke(circle, 0.5, 0.2, w, h)).toBe(true);
    expect(hitsStroke(circle, 0.21, 0.21, w, h)).toBe(false);
  });
  it("finds text anywhere on its words", () => {
    const text = stroke("text", [[0.2, 0.5]], "Too bright here");
    expect(hitsStroke(text, 0.24, 0.49, w, h)).toBe(true);
    expect(hitsStroke(text, 0.24, 0.7, w, h)).toBe(false);
  });
  it("takes the one on top", () => {
    expect(
      strokeAt(
        [
          line,
          stroke("line", [
            [0.5, 0],
            [0.5, 1]
          ])
        ],
        0.5,
        0.2,
        w,
        h
      )
    ).toBe(1);
    expect(strokeAt([line], 0.5, 0.9, w, h)).toBe(-1);
  });
  it("erases everything a fast drag passes over", () => {
    const low = moveStroke(line, 0, 0.5);
    expect(strokesAcross([line, low], [0.5, 0], [0.5, 1], w, h)).toEqual([0, 1]);
    expect(strokesAcross([line, low], [0.5, 0.3], [0.5, 0.5], w, h)).toEqual([]);
  });
  it("moves it whole, and never off the frame", () => {
    expect(moveStroke(line, 0.1, 0.1).points).toEqual([
      [0.3, 0.3],
      [0.9, 0.3]
    ]);
    expect(moveStroke(line, 0.9, -0.9).points).toEqual([
      [0.4, 0],
      [1, 0]
    ]);
  });
});

describe("drawings over frames", () => {
  const ids = (l: Note[]) => l.map((n) => n.id);
  const notes = [note("a", 10), note("b", 20), note("words", 14, undefined, []), note("c", 40, 50)];
  it("shows on its frame, or for the hold", () => {
    expect(ids(drawingsAt(notes, 10, 0))).toEqual(["a"]);
    expect(ids(drawingsAt(notes, 11, 0))).toEqual([]);
    expect(ids(drawingsAt(notes, 14, 4))).toEqual(["a"]);
    expect(ids(drawingsAt(notes, 15, 4))).toEqual([]);
    // A note on a range shows for the range, whatever the hold.
    expect(ids(drawingsAt(notes, 45, 0))).toEqual(["c"]);
    expect(ids(drawingsAt(notes, 52, 4))).toEqual([]);
  });
  it("holds until the next drawing, ten seconds at most", () => {
    expect(ids(drawingsAt(notes, 19, HOLD_NEXT))).toEqual(["a"]);
    expect(ids(drawingsAt(notes, 20, HOLD_NEXT))).toEqual(["b"]);
    expect(ids(drawingsAt(notes, 9, HOLD_NEXT))).toEqual([]);
    expect(ids(drawingsAt([note("a", 0)], 240, HOLD_NEXT, 24))).toEqual(["a"]);
    expect(ids(drawingsAt([note("a", 0)], 241, HOLD_NEXT, 24))).toEqual([]);
  });
  it("shows ghosts of the nearest drawings on each side, fainter farther away", () => {
    const g = (frame: number, each: number) => ghostsAt(notes, frame, drawingsAt(notes, frame, 0), each).map((x) => [x.note.id, x.opacity]);
    expect(g(25, 1)).toEqual([
      ["b", 0.3],
      ["c", 0.3]
    ]);
    expect(g(25, 2)).toEqual([
      ["b", 0.3],
      ["a", 0.15],
      ["c", 0.3]
    ]);
    expect(g(20, 3)).toEqual([
      ["a", 0.3],
      ["c", 0.3]
    ]);
    expect(g(25, 0)).toEqual([]);
    // More than a second away: no ghost.
    expect(g(100, 3)).toEqual([]);
  });
});
