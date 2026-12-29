import { describe, expect, it } from "vitest";
import { changeList, entriesOf, finder, mergeList, moveTo, refOf, refsOf, sendOrder } from "../../src/lib/lists";
import { newSecret, signEvent, type EventBody } from "../../src/lib/events";
import { reduce, type ReviewList } from "../../src/lib/state";
import { buildShots } from "../../src/lib/shots";
import { chipsOf, dayLabel, factsOf, foundNote, NO_FILTER, rowsOf, type Facts, type Look } from "../../src/lib/browse";
import type { FileEntry, MediaMeta } from "../../src/types";

const file = (path: string, mtime = 1000, local = true): FileEntry => ({ path, size: 10, mtime, local });
const FILES = [file("2026-01-08/Lamplight_Roughcut_v1.mp4", 1000, false), file("2026-01-09/Lamplight_Roughcut_v2.mp4", 2000, false), file("2026-01-09/trailer_v1.mp4", 3000), file("c/key_v001.png", 4000)];
const shots = buildShots(FILES, { "2026-01-09/trailer_v1.mp4": "t1", "c/key_v001.png": "k1" });
const all = shots.flatMap((s) => s.versions);
const at = (path: string) => all.find((v) => v.paths[0] === path)!;

const me = newSecret();
const gabe = newSecret();
let clock = 1000;
const ev = (body: EventBody, who = me) => signEvent(body, who, "x", (clock += 10));
const make = (items: string[]): EventBody => ({ kind: "list", list: { id: "l", name: "Dailies", items } });

describe("review lists", () => {
  it("tells apart files that have no id yet", () => {
    const refs = [at("2026-01-08/Lamplight_Roughcut_v1.mp4"), at("2026-01-09/trailer_v1.mp4")].map(refOf);
    expect(refs).toEqual(["path:2026-01-08/Lamplight_Roughcut_v1.mp4", "t1"]);
    expect(entriesOf(refs, finder(shots)).map((e) => e.hit?.item)).toEqual([at("2026-01-08/Lamplight_Roughcut_v1.mp4"), at("2026-01-09/trailer_v1.mp4")]);
  });

  it("drops the blank entries 0.7 saved for such files", () => {
    expect(reduce([ev(make(["", "t1", ""]))]).lists[0].items).toEqual(["t1"]);
  });

  it("finds a file by where it was once it has an id, also after it moved", () => {
    const later = buildShots([file("2026-01-09/Lamplight_Roughcut_v2.mp4"), file("moved/Lamplight_Roughcut_v1.mp4")], { "2026-01-09/Lamplight_Roughcut_v2.mp4": "c2", "moved/Lamplight_Roughcut_v1.mp4": "c1" });
    const metas = { c1: { source: { path: "2026-01-08/Lamplight_Roughcut_v1.mp4" } } } as unknown as Record<string, MediaMeta>;
    const entries = entriesOf(["path:2026-01-09/Lamplight_Roughcut_v2.mp4", "c2", "path:2026-01-08/Lamplight_Roughcut_v1.mp4", "path:gone.mp4"], finder(later, metas));
    expect(entries.map((e) => e.hit?.item.id)).toEqual(["c2", "c1", undefined]);
    expect(refsOf(entries)).toEqual(["c2", "c1", "path:gone.mp4"]);
  });

  it("says when a later version is out, unless it's in the list too", () => {
    const find = finder(shots);
    expect(entriesOf(["path:2026-01-08/Lamplight_Roughcut_v1.mp4"], find)[0].newer).toBe(at("2026-01-09/Lamplight_Roughcut_v2.mp4"));
    expect(entriesOf(["path:2026-01-08/Lamplight_Roughcut_v1.mp4", "path:2026-01-09/Lamplight_Roughcut_v2.mp4"], find).map((e) => e.newer)).toEqual([undefined, undefined]);
  });

  it("goes to a client in its order, a shot's versions together", () => {
    const entries = entriesOf(["k1", "path:2026-01-09/Lamplight_Roughcut_v2.mp4", "t1", "path:2026-01-08/Lamplight_Roughcut_v1.mp4"], finder(shots));
    expect(sendOrder(entries).map(refOf)).toEqual(["k1", "path:2026-01-08/Lamplight_Roughcut_v1.mp4", "path:2026-01-09/Lamplight_Roughcut_v2.mp4", "t1"]);
  });

  it("moves an item into any gap", () => {
    expect(moveTo(["a", "b", "c"], 0, 2)).toEqual(["b", "a", "c"]);
    expect(moveTo(["a", "b", "c"], 0, 3)).toEqual(["b", "c", "a"]);
    expect(moveTo(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  });
});

describe("two people changing one list", () => {
  const first = () => ev(make(["a", "b", "c"]));

  it("keeps both people's additions and removals, whoever's file arrives first", () => {
    const e = first();
    const saw = reduce([e]).lists[0] as ReviewList;
    const mine = ev(changeList(saw, { items: ["a", "b", "c", "d"] }));
    const theirs = ev(changeList(saw, { items: ["a", "x", "c"] }), gabe);
    expect(reduce([e, mine, theirs]).lists[0].items).toEqual(["a", "x", "c", "d"]);
    expect(reduce([theirs, e, mine]).lists[0].items).toEqual(["a", "x", "c", "d"]);
  });

  it("keeps a new name when someone adds a file at the same time", () => {
    const e = first();
    const saw = reduce([e]).lists[0] as ReviewList;
    const l = reduce([e, ev(changeList(saw, { name: "Friday" })), ev(changeList(saw, { items: ["a", "b", "c", "d"] }), gabe)]).lists[0];
    expect([l.name, l.items]).toEqual(["Friday", ["a", "b", "c", "d"]]);
  });

  it("takes the author's order as it is when nobody else changed it", () => {
    expect(mergeList({ name: "n", items: ["a", "b"] }, { name: "n", items: ["a", "b"] }, { name: "n", items: ["b", "a"] }).items).toEqual(["b", "a"]);
  });

  it("a list from an older app still replaces it, and a deleted one can come back", () => {
    const e = first();
    const gone = ev({ kind: "unlist", target: "l" });
    expect(reduce([e, ev(make(["z"]))]).lists[0].items).toEqual(["z"]);
    expect(reduce([e, gone]).lists).toEqual([]);
    expect(reduce([e, gone, ev(make(["a"]))]).lists[0].items).toEqual(["a"]);
  });
});

describe("finding files", () => {
  const facts: Facts = { ready: (id) => id === "t1", status: (v) => (v.id === "k1" ? "approved" : "review"), open: (v) => v.id === "t1", unread: () => false, notes: () => [] };
  const look: Look = { query: "", filter: NO_FILTER, order: "folder", group: true };
  const names = (l: Partial<Look>, now = 5000) => rowsOf(shots, { ...look, ...l }, facts, now).map((r) => r.item.name);

  it("one row a file, or every version", () => {
    expect(names({}).length).toBe(3);
    expect(names({ group: false }).length).toBe(4);
  });

  it("search takes words in any order, from names, folders and older versions", () => {
    expect(names({ query: "trailer 01-09/" })).toEqual(["trailer_v1.mp4"]);
    expect(names({ query: "V1 rough" })).toEqual(["Lamplight_Roughcut_v2.mp4"]);
    expect(names({ query: "cut nothing" })).toEqual([]);
  });

  it("search finds what notes say, on any version, and says which note", () => {
    const state = reduce([
      ev({ kind: "note", media: "t1", frame: 40, text: "Boom shadow top left", drawing: [] }),
      ev({ kind: "note", media: "k1", frame: 0, text: "Warmer", drawing: [] }, gabe)
    ]);
    const facts = factsOf(state, () => true, () => false);
    const rows = (query: string) => rowsOf(shots, { ...look, query }, facts, 5000);
    expect(rows("boom").map((r) => r.item.name)).toEqual(["trailer_v1.mp4"]);
    expect(rows("trailer shadow").map((r) => r.item.name)).toEqual(["trailer_v1.mp4"]);
    expect(rows("key shadow")).toEqual([]);
    expect(foundNote(rows("boom")[0], "boom", facts.notes)?.frame).toBe(40);
    // Found by its name: no note to point at.
    expect(foundNote(rows("trailer")[0], "trailer", facts.notes)).toBeNull();
  });

  it("a file nobody has set a status on has none", () => {
    const state = reduce([ev({ kind: "status", media: "t1", status: "review" })]);
    const facts = factsOf(state, () => true, () => false);
    const status = (s: "none" | "review") => rowsOf(shots, { ...look, filter: { ...NO_FILTER, status: [s] } }, facts, 5000).map((r) => r.item.name);
    expect(status("review")).toEqual(["trailer_v1.mp4"]);
    expect(status("none")).not.toContain("trailer_v1.mp4");
    expect(status("none").length).toBe(2);
  });

  it("filters by status, copy, notes, type and date", () => {
    expect(names({ filter: { ...NO_FILTER, status: ["approved"] } })).toEqual(["key_v001.png"]);
    expect(names({ filter: { ...NO_FILTER, copy: "ready" } })).toEqual(["trailer_v1.mp4"]);
    expect(names({ filter: { ...NO_FILTER, copy: "waiting", type: "movie" } })).toEqual(["Lamplight_Roughcut_v2.mp4"]);
    expect(names({ filter: { ...NO_FILTER, notes: "open" } })).toEqual(["trailer_v1.mp4"]);
    expect(names({ filter: { ...NO_FILTER, type: "still" } })).toEqual(["key_v001.png"]);
    expect(names({ filter: { ...NO_FILTER, days: 7 } }, 30 * 86_400_000)).toEqual([]);
  });

  it("sorts newest first", () => {
    expect(names({ order: "recent" })).toEqual(["key_v001.png", "trailer_v1.mp4", "Lamplight_Roughcut_v2.mp4"]);
  });

  it("each filter can be taken off on its own", () => {
    const chips = chipsOf({ ...NO_FILTER, status: ["approved", "changes"], days: 7 });
    expect(chips.map((c) => c.label)).toEqual(["Approved", "Needs changes", "Last 7 days"]);
    expect(chips[0].without).toEqual({ ...NO_FILTER, status: ["changes"], days: 7 });
  });

  it("names days", () => {
    const now = new Date(2026, 11, 26, 9).getTime();
    expect(dayLabel(new Date(2026, 11, 26, 1).getTime(), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 11, 25, 23).getTime(), now)).toBe("Yesterday");
  });
});
