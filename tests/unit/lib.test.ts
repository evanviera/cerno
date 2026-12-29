import { describe, expect, it } from "vitest";
import type { FileEntry } from "../../src/types";
import { buildShots, groupFiles } from "../../src/lib/shots.js";
import { framesToTimecode, parseTimecode, sameMoment, timecodeAt, timecodeRange } from "../../src/lib/timecode.js";
import { newSecret, publicKey, signEvent, verifyEvent, type CernoEvent } from "../../src/lib/events.js";
import { reduce, statusOf } from "../../src/lib/state.js";
import { CHUNK, contentKey, liveRoom, newKey, openFile, openStream, openText, sealedSize, sealFile, sealStream, sealText, shareId } from "../../src/lib/seal.js";
import { memorySource } from "../../src/player/bytes.js";
import { estimateOffset, followAction, readyCount, sessionItems, sheetParts } from "../../src/lib/live.js";
import { clientAllowed, parseShareUrl, shareUrl, teamEventsFor } from "../../src/lib/share.js";
import { placeFrom } from "../../src/viewer/useShareLink.js";

const file = (path: string, mtime = 1): FileEntry => ({ path, size: 10, mtime, local: true });

describe("shots", () => {
  it("groups versions into shots and frames into sequences", () => {
    const files = [file("sh010/sh010_v001.mov"), file("sh010/sh010_v002.mov"), ...[1001, 1002, 1003].map((n) => file(`sh020/v004/comp.${n}.exr`)), file("art/key.png")];
    expect(groupFiles(files).find((d) => d.kind === "sequence")?.paths).toHaveLength(3);
    const shots = buildShots(files);
    const sh010 = shots.find((s) => s.name === "sh010")!;
    expect(sh010.versions.map((v) => v.label)).toEqual(["v001", "v002"]);
    const seq = shots.find((s) => s.versions[0].kind === "sequence")!;
    expect(seq.versions[0].label).toBe("v004");
  });
});

describe("timecode", () => {
  it("shortens the end of a range to what changes, never below seconds and frames", () => {
    expect(timecodeRange(252, 292, [24, 1], "01:00:00:00")).toBe("01:00:10:12–12:04");
    expect(timecodeRange(1430, 1450, [24, 1], "01:00:00:00")).toBe("01:00:59:14–01:00:10");
  });
  it("finds the same moment at another frame rate", () => {
    expect(sameMoment(48, [24, 1], [25, 1])).toBe(50);
    expect(sameMoment(48, [24, 1], [24, 1])).toBe(48);
  });
  it("counts non-drop and drop-frame", () => {
    expect(framesToTimecode(24 * 3600, [24, 1])).toBe("01:00:00:00");
    expect(framesToTimecode(1800, [30000, 1001])).toBe("00:01:00;02");
    expect(parseTimecode("01:00:10:00", [24000, 1001])).toBe(3600 * 24 + 240);
    expect(timecodeAt(24, [24, 1], "01:00:00:00")).toBe("01:00:01:00");
  });
});

describe("events and state", () => {
  const a = newSecret();
  const b = newSecret();
  it("signs and refuses tampering", () => {
    const e = signEvent({ kind: "note", media: "m1", frame: 3, text: "warmer" }, a, "Evan");
    expect(verifyEvent(e)).toBe(true);
    expect(verifyEvent({ ...e, text: "colder" })).toBe(false);
    expect(verifyEvent({ ...e, by: publicKey(b) })).toBe(false);
  });
  it("only lets authors edit and delete, and the latest status wins", () => {
    const note = signEvent({ kind: "note", media: "m1", frame: 3, text: "warmer" }, a, "Evan", 1);
    const otherEdit = signEvent({ kind: "edit", target: note.id, text: "hacked" }, b, "Gabe", 2);
    const ownEdit = signEvent({ kind: "edit", target: note.id, text: "warmer, please" }, a, "Evan", 3);
    const del = signEvent({ kind: "delete", target: note.id }, b, "Gabe", 4);
    const s1 = signEvent({ kind: "status", media: "m1", status: "changes" }, b, "Gabe", 5);
    const s2 = signEvent({ kind: "status", media: "m1", status: "approved" }, a, "Evan", 6);
    const st = reduce([note, otherEdit, ownEdit, del, s2, s1]);
    expect(st.notes.get("m1")?.[0].text).toBe("warmer, please");
    expect(statusOf(st, "m1")).toBe("approved");
  });
});

describe("sealing", () => {
  it("round-trips files of several chunks and refuses the wrong key, name or length", async () => {
    const key = contentKey(newKey(), "pw");
    const plain = new Uint8Array(CHUNK * 2 + 123);
    for (let i = 0; i < plain.length; i += 1) plain[i] = i % 251;
    const sealed = await sealFile(plain, key, "abc.review.mp4");
    expect(Buffer.from(await openFile(sealed, key, "abc.review.mp4")).equals(Buffer.from(plain))).toBe(true);
    await expect(openFile(sealed, key, "other.review.mp4")).rejects.toThrow();
    await expect(openFile(sealed, contentKey(newKey()), "abc.review.mp4")).rejects.toThrow();
    await expect(openFile(sealed.subarray(0, sealed.length - CHUNK), key, "abc.review.mp4")).rejects.toThrow();
    const flipped = sealed.slice();
    flipped[100] ^= 1;
    await expect(openFile(flipped, key, "abc.review.mp4")).rejects.toThrow();
  });
  it("seals and opens a piece at a time, in the same layout", async () => {
    const key = contentKey(newKey());
    const plain = new Uint8Array(CHUNK * 3 + 777);
    for (let i = 0; i < plain.length; i += 1) plain[i] = (i * 7) % 253;
    const src = memorySource(plain.buffer);
    const pieces: Uint8Array[] = [];
    for await (const p of sealStream((at, n) => src.read(at, n), src.size, key, "f.review.mp4", CHUNK + 5)) pieces.push(p);
    expect(pieces.slice(0, -1).every((p) => p.length === CHUNK + 5)).toBe(true);
    const sealed = Buffer.concat(pieces);
    expect(sealed.length).toBe(sealedSize(plain.length));
    expect(Buffer.from(await openFile(sealed, key, "f.review.mp4")).equals(Buffer.from(plain))).toBe(true);
    // opening as it downloads, in odd-sized pieces
    let at = 0;
    const next = async () => (at < sealed.length ? sealed.subarray(at, (at += 70_001)) : null);
    expect(Buffer.from(await openStream(next, key, "f.review.mp4")).equals(Buffer.from(plain))).toBe(true);
    let cut = 0;
    const short = sealed.subarray(0, sealed.length - 10);
    await expect(openStream(async () => (cut < short.length ? short.subarray(cut, (cut += 1 << 20)) : null), key, "f.review.mp4")).rejects.toThrow();
    // an empty file still has one (empty) chunk
    const empty: Uint8Array[] = [];
    for await (const p of sealStream(async () => new Uint8Array(0), 0, key, "e", 1 << 20)) empty.push(p);
    expect(Buffer.concat(empty).length).toBe(sealedSize(0));
    expect((await openFile(Buffer.concat(empty), key, "e")).length).toBe(0);
  });
  it("seals text and names rooms and links", () => {
    const k = contentKey(newKey());
    expect(openText(sealText("hello", k), k)).toBe("hello");
    expect(openText(sealText("hello", k), contentKey(newKey()))).toBeNull();
    const key = newKey();
    expect(liveRoom(key)).toMatch(/^[0-9a-f]{32}$/);
    expect(shareId(key)).toMatch(/^[A-Za-z0-9_-]{16}$/);
  });
});

describe("live", () => {
  it("counts who has the session's copies", () => {
    const all = { have: 4, of: 4, pct: 1 };
    const some = { have: 1, of: 4, pct: 0.3 };
    expect(readyCount([{ name: "You", ready: all }, { name: "Gabe", ready: some }, { name: "Dana", ready: all }])).toEqual({ ready: 2, of: 3, waiting: ["Gabe"] });
    // Someone on an older Cerno doesn't say, so they aren't counted either way.
    expect(readyCount([{ name: "You", ready: all }, { name: "Old" }])).toEqual({ ready: 1, of: 1, waiting: [] });
    expect(sessionItems(["a", "b", "a", ""], "c")).toEqual(["a", "b"]);
    expect(sessionItems([], "c")).toEqual(["c"]);
    expect(sessionItems(null, null)).toEqual([]);
  });

  it("sends a long drawing in messages the service passes on", () => {
    const stroke = (n: number) => ({ tool: "pen" as const, color: "#fff", width: 0.004, points: Array.from({ length: n }, (_, i) => [i / n, 0.5] as [number, number]) });
    const strokes = Array.from({ length: 40 }, () => stroke(120));
    const parts = sheetParts(strokes);
    expect(parts.length).toBeGreaterThan(1);
    expect(Math.max(...parts.map((p) => JSON.stringify(p).length))).toBeLessThan(20_000);
    expect(parts.flatMap((p) => p.strokes)).toHaveLength(40);
    expect(parts.map((p) => p.from)).toEqual(parts.map((_, i) => parts.slice(0, i).reduce((a, p) => a + p.strokes.length, 0)));
    // Clearing is one empty message.
    expect(sheetParts([])).toEqual([{ from: 0, strokes: [] }]);
  });

  it("picks the sample with the shortest round trip", () => {
    expect(estimateOffset([{ t0: 0, t1: 600, t2: 200 }, { t0: 1000, t1: 1520, t2: 1040 }])).toEqual({ offset: 500, rtt: 40 });
  });
  it("does nothing under a frame, nudges a few frames, seeks beyond", () => {
    const playing = { playing: true, rate: 1 };
    expect(followAction({ frame: 10, playing: true }, 10.5, playing, 100).kind).toBe("none");
    const n = followAction({ frame: 10, playing: true }, 12, playing, 100);
    expect(n.kind).toBe("nudge");
    expect(n.kind === "nudge" && n.rate > 1 && n.rate <= 1.03).toBe(true);
    expect(followAction({ frame: 10, playing: true }, 30, playing, 100)).toEqual({ kind: "seek", frame: 30, play: true });
    expect(followAction({ frame: 10, playing: false }, 40, { playing: false, rate: 1 }, 100)).toEqual({ kind: "seek", frame: 40, play: false });
  });
});

describe("client links", () => {
  const team = newSecret();
  const client = newSecret();
  it("parses links", () => {
    const key = newKey();
    const id = shareId(key);
    expect(parseShareUrl(shareUrl("https://review.forme.md/", id, key))).toEqual({ id, key });
    expect(placeFrom({ pathname: `/s/${id}`, search: "", hash: `#${key}` })).toEqual({ id, key });
    expect(placeFrom({ pathname: "/viewer.html", search: `?s=${id}`, hash: `#${key}` })).toEqual({ id, key });
    expect(placeFrom({ pathname: `/s/${id}`, search: "", hash: "" })).toBeNull();
  });
  it("lets clients add notes, replies and a status on the versions they were sent only", () => {
    const note = signEvent({ kind: "note", media: "m1", frame: 1, text: "hi", client: true }, client, "Dana");
    const reply = signEvent({ kind: "reply", target: note.id, text: "and here", client: true }, client, "Dana");
    const elsewhere = signEvent({ kind: "note", media: "m9", frame: 1, text: "hi", client: true }, client, "Dana");
    const list = signEvent({ kind: "list", list: { id: "l", name: "x", items: ["m1"] }, client: true }, client, "Dana");
    const notClient = signEvent({ kind: "note", media: "m1", frame: 1, text: "pretend team" }, client, "Evan");
    const byId = new Map([note, reply, elsewhere, list, notClient].map((e) => [e.id, e] as [string, CernoEvent]));
    expect([note, reply, elsewhere, list, notClient].map((e) => clientAllowed(e, ["m1"], byId))).toEqual([true, true, false, false, false]);
  });
  it("sends the team's answers to a link, and its own notes only if they were shared", () => {
    const cNote = signEvent({ kind: "note", media: "m1", frame: 1, text: "warmer?", client: true }, client, "Dana", 10);
    const answer = signEvent({ kind: "reply", target: cNote.id, text: "yes" }, team, "Evan", 20);
    const internal = signEvent({ kind: "note", media: "m1", frame: 5, text: "internal" }, team, "Evan", 30);
    const old = signEvent({ kind: "note", media: "m1", frame: 5, text: "before the link" }, team, "Evan", 1);
    const all = [cNote, answer, internal, old];
    const byId = new Map(all.map((e) => [e.id, e] as [string, CernoEvent]));
    expect(teamEventsFor(["m1"], 5, all, byId, false)).toEqual([answer]);
    expect(teamEventsFor(["m1"], 5, all, byId, true)).toEqual([answer, internal]);
  });
});
