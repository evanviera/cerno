import type { Stroke } from "../types";
import type { CernoEvent, ShareInfo, Status } from "./events";
import type { Fix, Fixes } from "./versions";
import { cleanItems, mergeList } from "./lists.js";

// Events from every computer's file (and client notes) -> what the review
// looks like now. Pure. Rules: only an author edits or deletes their own
// note or reply; anyone resolves, reopens or sets a status; the latest
// status and profile win (ties go to the lower id, so every copy agrees).
// Changes to a review list are put together (lib/lists).

export interface Reply {
  id: string;
  by: string;
  name: string;
  at: number;
  text: string;
  edited?: number;
  client?: boolean;
}

export interface Note {
  id: string;
  media: string;
  frame: number;
  frameEnd?: number;
  text: string;
  drawing: Stroke[];
  by: string;
  name: string;
  at: number;
  edited?: number;
  resolved: { by: string; name: string; at: number } | null;
  replies: Reply[];
  client?: boolean;
}

export interface StatusMark {
  value: Status;
  by: string;
  name: string;
  at: number;
}

export interface ReviewList {
  id: string;
  name: string;
  /** What's in it, in order: media ids, or "path:<file>" for a file that has none yet (lib/lists). */
  items: string[];
  by: string;
  at: number;
}

/** A link sent to a client: who made it and when, and whether someone took it down. */
export interface ClientLink extends ShareInfo {
  by: string;
  name: string;
  at: number;
  down?: { name: string; at: number };
}

export interface Person {
  device: string;
  name: string;
  email?: string;
  at: number;
}

export interface ReviewState {
  notes: Map<string, Note[]>;
  status: Map<string, StatusMark>;
  lists: ReviewList[];
  /** Client links that haven't been taken down (they may have expired). */
  shares: ClientLink[];
  /** Every client link ever made here, oldest first. */
  links: ClientLink[];
  people: Map<string, Person>;
  /** Every note by id, for replies and links. */
  byId: Map<string, Note>;
  /** Versions people corrected by hand (lib/versions). */
  fixes: Fixes;
}

function later(a: { at: number; id: string }, b: { at: number; id: string }): boolean {
  return a.at > b.at || (a.at === b.at && a.id < b.id);
}

export function reduce(events: Iterable<CernoEvent>): ReviewState {
  const all = [...new Map([...events].map((e) => [e.id, e])).values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const byId = new Map<string, Note>();
  const replyOwner = new Map<string, { note: Note; reply: Reply }>();
  const status = new Map<string, StatusMark & { id: string }>();
  const lists = new Map<string, ReviewList & { id: string; ev: string; gone?: boolean }>();
  const shares = new Map<string, ClientLink>();
  const people = new Map<string, Person & { id: string }>();
  const deleted = new Set<string>();
  const groups = new Map<string, Fix>();
  const numbers = new Map<string, string>();

  for (const e of all) {
    switch (e.kind) {
      case "note":
        if (!e.media || e.frame === undefined || deleted.has(e.id)) break;
        byId.set(e.id, {
          id: e.id,
          media: e.media,
          frame: e.frame,
          frameEnd: e.frameEnd !== undefined && e.frameEnd > e.frame ? e.frameEnd : undefined,
          text: e.text ?? "",
          drawing: e.drawing ?? [],
          by: e.by,
          name: e.name,
          at: e.at,
          resolved: null,
          replies: [],
          client: e.client
        });
        break;
      case "reply": {
        const note = e.target ? byId.get(e.target) : undefined;
        if (!note || deleted.has(e.id)) break;
        const reply: Reply = { id: e.id, by: e.by, name: e.name, at: e.at, text: e.text ?? "", client: e.client };
        note.replies.push(reply);
        replyOwner.set(e.id, { note, reply });
        break;
      }
      case "edit": {
        if (!e.target) break;
        const note = byId.get(e.target);
        if (note && note.by === e.by) {
          if (e.text !== undefined) note.text = e.text;
          if (e.drawing !== undefined) note.drawing = e.drawing;
          note.edited = e.at;
        }
        const r = replyOwner.get(e.target);
        if (r && r.reply.by === e.by && e.text !== undefined) {
          r.reply.text = e.text;
          r.reply.edited = e.at;
        }
        break;
      }
      case "delete": {
        if (!e.target) break;
        const note = byId.get(e.target);
        if (note && note.by === e.by) {
          byId.delete(e.target);
          deleted.add(e.target);
        }
        const r = replyOwner.get(e.target);
        if (r && r.reply.by === e.by) {
          r.note.replies = r.note.replies.filter((x) => x.id !== e.target);
          replyOwner.delete(e.target);
          deleted.add(e.target);
        }
        break;
      }
      case "resolve":
      case "reopen": {
        const note = e.target ? byId.get(e.target) : undefined;
        if (note) note.resolved = e.kind === "resolve" ? { by: e.by, name: e.name, at: e.at } : null;
        break;
      }
      case "status": {
        if (!e.media || !e.status) break;
        const prev = status.get(e.media);
        if (!prev || later(e, prev)) status.set(e.media, { value: e.status, by: e.by, name: e.name, at: e.at, id: e.id });
        break;
      }
      case "list": {
        if (!e.list) break;
        const prev = lists.get(e.list.id);
        const { id, was } = e.list;
        // Before 0.8 a list came whole, and the latest one won.
        if (prev && !was && !later({ at: e.at, id: e.id }, { at: prev.at, id: prev.ev })) break;
        const next = { name: String(e.list.name), items: cleanItems(e.list.items) };
        lists.set(id, { id, ...(prev && was ? mergeList(prev, { name: String(was.name), items: cleanItems(was.items) }, next) : next), by: e.by, at: e.at, ev: e.id });
        break;
      }
      case "unlist": {
        const prev = e.target ? lists.get(e.target) : undefined;
        if (prev && e.at >= prev.at) prev.gone = true;
        break;
      }
      case "share":
        if (e.share) shares.set(e.share.id, { ...e.share, by: e.by, name: e.name, at: e.at });
        break;
      case "unshare": {
        const s = e.target ? shares.get(e.target) : undefined;
        if (s && !s.down) s.down = { name: e.name, at: e.at };
        break;
      }
      // In time order, so the latest correction of each file or name stands. No shot: back to automatic.
      case "group":
        for (const item of Array.isArray(e.list?.items) ? e.list.items : []) {
          if (e.list!.id) groups.set(item, { shot: e.list!.id, name: e.list!.name, by: e.name, at: e.at });
          else groups.delete(item);
        }
        break;
      case "number":
        if (!e.media) break;
        if (e.text) numbers.set(e.media, e.text);
        else numbers.delete(e.media);
        break;
      case "profile": {
        const prev = people.get(e.by);
        if (!prev || later(e, prev)) people.set(e.by, { device: e.by, name: e.name, email: e.email, at: e.at, id: e.id });
        break;
      }
    }
  }

  const notes = new Map<string, Note[]>();
  for (const n of byId.values()) {
    const list = notes.get(n.media) ?? [];
    list.push(n);
    notes.set(n.media, list);
  }
  for (const list of notes.values()) list.sort((a, b) => a.frame - b.frame || a.at - b.at);
  return {
    notes,
    status: new Map([...status].map(([k, { id: _id, ...v }]) => [k, v])),
    lists: [...lists.values()].filter((l) => !l.gone).map(({ ev: _ev, gone: _g, ...l }) => l),
    shares: [...shares.values()].filter((s) => !s.down),
    links: [...shares.values()],
    people: new Map([...people].map(([k, { id: _id, ...v }]) => [k, v])),
    byId,
    fixes: { groups, numbers }
  };
}

export function statusOf(state: ReviewState, media: string): Status {
  return state.status.get(media)?.value ?? "review";
}

/** What the team sees: nobody has set a status yet, or one of the three. */
export type ShownStatus = Status | "none";

export function shownStatus(state: ReviewState, media: string): ShownStatus {
  return state.status.get(media)?.value ?? "none";
}

export function openCount(state: ReviewState, media: string): number {
  return (state.notes.get(media) ?? []).filter((n) => !n.resolved).length;
}

/** Notes whose frame (or range) covers `frame`. */
export function notesAt(notes: Note[], frame: number, hold = 0): Note[] {
  return notes.filter((n) => frame >= n.frame && frame <= (n.frameEnd ?? n.frame + hold));
}

/** Hold setting: a drawing stays until the next one (or this many seconds, whichever comes first). */
export const HOLD_NEXT = -1;
export const HOLD_NEXT_SECONDS = 10;

/**
 * Drawings to show on a frame. A note on a range shows for the range. Others
 * show for `hold` more frames, or with HOLD_NEXT until the next frame that
 * has a drawing.
 */
export function drawingsAt(notes: Note[], frame: number, hold: number, fps = 24): Note[] {
  const drawn = notes.filter((n) => n.drawing.length > 0);
  const last = (n: Note) => {
    if (n.frameEnd !== undefined) return n.frameEnd;
    if (hold !== HOLD_NEXT) return n.frame + hold;
    const next = drawn.reduce((a, x) => (x.frame > n.frame && x.frame < a ? x.frame : a), Infinity);
    return Math.min(next - 1, n.frame + Math.round(fps * HOLD_NEXT_SECONDS));
  };
  return drawn.filter((n) => frame >= n.frame && frame <= last(n));
}

export interface Ghost {
  note: Note;
  /** How faint: 0–1. */
  opacity: number;
}

/**
 * The drawings nearest this frame that aren't on it, for drawing over motion:
 * up to `each` frames that have one on either side, within a second, fainter
 * the farther away they are in line.
 */
export function ghostsAt(notes: Note[], frame: number, shown: Note[], each: number, fps = 24): Ghost[] {
  const near = notes.filter((n) => n.drawing.length > 0 && !shown.includes(n) && Math.abs(n.frame - frame) <= Math.round(fps));
  const out: Ghost[] = [];
  for (const side of [-1, 1]) {
    const frames = [...new Set(near.filter((n) => Math.sign(n.frame - frame) === side).map((n) => n.frame))].sort((a, b) => side * (a - b)).slice(0, each);
    frames.forEach((f, i) => near.filter((n) => n.frame === f).forEach((note) => out.push({ note, opacity: 0.3 / (i + 1) })));
  }
  return out;
}

/** The nearest note after (1) or before (-1) a frame. */
export function noteBeside(notes: Note[], frame: number, dir: 1 | -1): Note | undefined {
  return [...notes].sort((a, b) => dir * (a.frame - b.frame)).find((n) => dir * (n.frame - frame) > 0);
}
