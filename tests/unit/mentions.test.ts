import { describe, expect, it } from "vitest";
import { publicKey, signEvent, type EventBody } from "../../src/lib/events.js";
import { reduce } from "../../src/lib/state.js";
import { insertMention, matchNames, mentionQuery, mentionsMe, mentionsOf, splitMentions, teammates } from "../../src/lib/mentions.js";

const evan = "11".repeat(32);
const gabe = "22".repeat(32);
const mira = "33".repeat(32);

describe("@mentions", () => {
  it("picks out full names and first names, not emails or other words", () => {
    const names = ["Gabe Ortiz", "Mira"];
    expect(splitMentions("@Gabe Ortiz look at the sky", names)).toEqual([{ text: "@Gabe Ortiz", mention: "Gabe Ortiz" }, { text: " look at the sky" }]);
    expect(
      splitMentions("ok @gabe, and @Mira.", names)
        .filter((p) => p.mention)
        .map((p) => p.mention)
    ).toEqual(["Gabe Ortiz", "Mira"]);
    expect(splitMentions("mail gabe@x.com or @Mirage", names)).toEqual([{ text: "mail gabe@x.com or @Mirage" }]);
    expect(mentionsMe("thanks @Evan!", "Evan Viera")).toBe(true);
    expect(mentionsMe("thanks Evan", "Evan Viera")).toBe(false);
    expect(mentionsMe("@Evan", "")).toBe(false);
  });

  it("the team is everyone else who wrote or has a profile, by their latest name", () => {
    const ev = (secret: string, body: EventBody, name: string, at: number) => signEvent(body, secret, name, at);
    const events = [
      ev(gabe, { kind: "note", media: "m1", frame: 3, text: "@Evan the sky pops" }, "Gabe", 1000),
      ev(mira, { kind: "profile" }, "Mira", 1100),
      ev(gabe, { kind: "profile" }, "Gabe Ortiz", 2000),
      ev(evan, { kind: "note", media: "m1", frame: 5, text: "mine" }, "Evan", 1200)
    ];
    const state = reduce(events);
    expect(teammates(state, publicKey(evan), "Evan").map((t) => t.name)).toEqual(["Gabe Ortiz", "Mira"]);
    const note = [...state.byId.values()].find((n) => n.text === "mine")!;
    const reply = ev(mira, { kind: "reply", target: note.id, text: "@evan done" }, "Mira", 1300);
    const mine = mentionsOf(reduce([...events, reply]).byId.values(), publicKey(evan), "Evan");
    expect(mine.map((m) => [m.name, m.text])).toEqual([
      ["Gabe", "@Evan the sky pops"],
      ["Mira", "@evan done"]
    ]);
  });

  it("the picker follows what's typed after @", () => {
    expect(mentionQuery("hi @ga", 6)).toEqual({ start: 3, query: "ga" });
    expect(mentionQuery("hi @Gabe Or", 11)).toEqual({ start: 3, query: "Gabe Or" });
    expect(mentionQuery("me@ga", 5)).toBeNull();
    expect(mentionQuery("@ga\nx", 5)).toBeNull();
    expect(matchNames(["Gabe Ortiz", "Mira", "Orla"], "or")).toEqual(["Gabe Ortiz", "Orla"]);
    expect(matchNames(["Gabe Ortiz", "Mira"], "gabe o")).toEqual(["Gabe Ortiz"]);
    expect(insertMention("hi @ga there", 3, 6, "Gabe Ortiz")).toEqual({ text: "hi @Gabe Ortiz there", caret: 15 });
  });
});
