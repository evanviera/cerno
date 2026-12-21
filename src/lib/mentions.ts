import type { Note, ReviewState } from "./state";

// @mentions live in the note text as "@Name". No format change: older apps
// show the text as it is, and the event stays the same signed shape. Names
// come from the team (profiles and anyone who wrote a note or reply); clients
// aren't on the list because they get no notifications. "@First" works too.

const WORD = /[\p{L}\p{N}_]/u;

export interface Piece {
  text: string;
  /** The full name this "@…" points at. */
  mention?: string;
}

export interface Teammate {
  name: string;
  device: string;
}

/** Everyone on the team you could mention, by their latest name. Leaves out this computer and your own name. */
export function teammates(state: ReviewState, me: string, myName = ""): Teammate[] {
  const latest = new Map<string, { name: string; at: number }>();
  const see = (by: string, name: string, at: number) => {
    const p = latest.get(by);
    if (!p || at >= p.at) latest.set(by, { name, at });
  };
  for (const n of state.byId.values()) {
    if (!n.client) see(n.by, n.name, n.at);
    for (const r of n.replies) if (!r.client) see(r.by, r.name, r.at);
  }
  for (const p of state.people.values()) see(p.device, p.name, p.at);
  latest.delete(me);
  const mine = myName.trim().toLowerCase();
  const byName = new Map<string, Teammate>();
  for (const [device, { name }] of latest) {
    const t = name.trim();
    if (t && t.toLowerCase() !== mine && !byName.has(t.toLowerCase())) byName.set(t.toLowerCase(), { name: t, device });
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** What "@…" can match: each full name, and its first word. Longest first. */
function handles(names: string[]): { handle: string; name: string }[] {
  const out: { handle: string; name: string }[] = [];
  for (const name of names) {
    out.push({ handle: name.toLowerCase(), name });
    const first = name.split(/\s+/)[0];
    if (first && first !== name) out.push({ handle: first.toLowerCase(), name });
  }
  return out.sort((a, b) => b.handle.length - a.handle.length);
}

/** Text cut into plain pieces and "@Name" pieces for these names. */
export function splitMentions(text: string, names: string[]): Piece[] {
  if (!text.includes("@") || !names.length) return [{ text }];
  const hs = handles(names);
  const lower = text.toLowerCase();
  const out: Piece[] = [];
  let plain = 0;
  for (let i = text.indexOf("@"); i >= 0; i = text.indexOf("@", i + 1)) {
    if (i > 0 && WORD.test(text[i - 1])) continue; // an email address
    const hit = hs.find((h) => lower.startsWith(h.handle, i + 1) && !WORD.test(text[i + 1 + h.handle.length] ?? ""));
    if (!hit) continue;
    if (i > plain) out.push({ text: text.slice(plain, i) });
    const end = i + 1 + hit.handle.length;
    out.push({ text: text.slice(i, end), mention: hit.name });
    plain = end;
    i = end - 1;
  }
  if (plain < text.length) out.push({ text: text.slice(plain) });
  return out;
}

export function mentionsMe(text: string, myName: string): boolean {
  return !!myName.trim() && splitMentions(text, [myName.trim()]).some((p) => p.mention);
}

export interface Mention {
  /** The note's or reply's id. */
  id: string;
  note: Note;
  name: string;
  at: number;
  text: string;
}

/** Notes and replies by others that mention you, newest last. */
export function mentionsOf(notes: Iterable<Note>, me: string, myName: string): Mention[] {
  const out: Mention[] = [];
  if (!myName.trim()) return out;
  const mine = myName.trim().toLowerCase();
  const byOther = (by: string, name: string) => by !== me && name.trim().toLowerCase() !== mine;
  for (const n of notes) {
    if (byOther(n.by, n.name) && mentionsMe(n.text, myName)) out.push({ id: n.id, note: n, name: n.name, at: n.at, text: n.text });
    for (const r of n.replies) if (byOther(r.by, r.name) && mentionsMe(r.text, myName)) out.push({ id: r.id, note: n, name: r.name, at: r.at, text: r.text });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Does this note (or a reply on it) mention you? */
export function noteMentions(n: Note, myName: string): boolean {
  return mentionsMe(n.text, myName) || n.replies.some((r) => mentionsMe(r.text, myName));
}

/** The "@…" being typed just before the caret, if any. */
export function mentionQuery(value: string, caret: number): { start: number; query: string } | null {
  const start = value.lastIndexOf("@", caret - 1);
  if (start < 0 || caret - start > 41) return null;
  if (start > 0 && WORD.test(value[start - 1])) return null;
  const query = value.slice(start + 1, caret);
  if (query.includes("\n") || query.startsWith(" ") || query.includes("  ")) return null;
  return { start, query };
}

/** Names that fit what's typed after "@": the start of the name or of any word in it. */
export function matchNames(names: string[], query: string, max = 6): string[] {
  const q = query.toLowerCase();
  return names
    .filter((n) => {
      const l = n.toLowerCase();
      return l.startsWith(q) || (!q.includes(" ") && l.split(/\s+/).some((w) => w.startsWith(q)));
    })
    .slice(0, max);
}

/** Put "@Name " in place of what was typed. */
export function insertMention(value: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const text = `${value.slice(0, start)}@${name} ${value.slice(caret).replace(/^ /, "")}`;
  return { text, caret: start + name.length + 2 };
}
