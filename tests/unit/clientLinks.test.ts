import { describe, expect, it } from "vitest";
import type { ShareInfo } from "../../src/lib/events.js";
import type { Shot } from "../../src/types.js";
import { linkRows, openedLabel, untilLabel } from "../../src/lib/clientLinks.js";
import { newSecret, signEvent } from "../../src/lib/events.js";
import { paths } from "../../src/lib/folder.js";
import { reduce } from "../../src/lib/state.js";

const NOW = new Date(2026, 11, 24, 12).getTime();
const DAY = 86_400_000;
const [A, B] = ["a".repeat(16), "b".repeat(16)];
const share = (id: string, media: string[], expires = NOW + 5 * DAY): ShareInfo => ({
  id,
  key: "0".repeat(64),
  url: `https://x/s/${id}`,
  title: id,
  media,
  expires,
  password: false,
  downloads: false
});
const shots = [{ key: "sh010", name: "sh010", dir: "", versions: [{ id: A, label: "v001", name: "sh010_v001.mov", paths: ["sh010_v001.mov"] }] }] as unknown as Shot[];

describe("client links", () => {
  it("lists working and ended links with what clients wrote through each", () => {
    const [evan, gabe, dana] = [newSecret(), newSecret(), newSecret()];
    const one = signEvent({ kind: "share", share: share("one", [A, B]) }, evan, "Evan", NOW - 4 * DAY);
    const two = signEvent({ kind: "share", share: share("two", [A]) }, gabe, "Gabe", NOW - 3 * DAY);
    const old = signEvent({ kind: "share", share: share("old", [A], NOW - DAY) }, evan, "Evan", NOW - 8 * DAY);
    const down = signEvent({ kind: "share", share: share("down", [A]) }, evan, "Evan", NOW - 7 * DAY);
    const gone = signEvent({ kind: "unshare", target: "down" }, gabe, "Gabe", NOW - 2 * DAY);
    const note = signEvent({ kind: "note", media: A, frame: 3, text: "Warmer?", client: true }, dana, "Dana", NOW - DAY);
    const answer = signEvent({ kind: "reply", target: note.id, text: "Yes" }, evan, "Evan", NOW - DAY + 1);
    const thanks = signEvent({ kind: "reply", target: note.id, text: "Thanks", client: true }, dana, "Dana", NOW - DAY + 2);
    const state = reduce([one, two, old, down, gone, note, answer, thanks]);
    const { working, ended } = linkRows(
      state,
      shots,
      new Map([
        [note.id, "one"],
        [thanks.id, "one"]
      ]),
      NOW
    );

    expect(working.map((r) => [r.link.id, r.link.name, r.notes, r.names])).toEqual([
      ["two", "Gabe", 0, []],
      ["one", "Evan", 2, ["Dana"]]
    ]);
    expect(working[1].versions.map((v) => [v.item?.label ?? null, v.notes])).toEqual([
      ["v001", 2],
      [null, 0]
    ]);
    expect(ended.map((r) => [r.link.id, r.ended!.why, r.ended!.name])).toEqual([
      ["old", "expired", undefined],
      ["down", "down", "Gabe"]
    ]);
    // A link taken down is gone from the ones in use.
    expect(state.shares.map((s) => s.id)).not.toContain("down");
  });

  it("knows a client's notes file by its link", () => {
    const id = "AbC_-456789012ef";
    expect(paths.clientLink(paths.clientNotes(id))).toBe(id);
    expect(paths.clientLink(paths.notes("0".repeat(64)))).toBeNull();
  });

  it("says plainly whether a link was opened and how long it has", () => {
    expect(openedLabel({ count: 0, last: 0 }, NOW)).toBe("Not opened yet");
    expect(openedLabel({ count: 1, last: NOW - 60_000 }, NOW)).toMatch(/^Opened once, today at /);
    expect(openedLabel({ count: 3, last: NOW - 2 * DAY }, NOW)).toMatch(/^Opened 3 times, last on /);
    expect(openedLabel({ count: 1, last: NOW - 2 * DAY, partial: true }, NOW)).toMatch(/^Last opened on /);
    expect(openedLabel(null, NOW)).toBe("Made before Cerno counted openings");
    expect(untilLabel(NOW + 14 * DAY, NOW)).toContain("14 more days");
    expect(untilLabel(NOW + 3_600_000, NOW)).toContain("1 more hour");
  });
});
