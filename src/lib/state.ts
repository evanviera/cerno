import type { Stroke } from "../types";
import type { CernoEvent, ShareInfo, Status } from "./events";
import type { Fix, Fixes } from "./versions";

// Events from every computer's file (and client notes) -> what the review
// looks like now. Pure. Rules: only an author edits or deletes their own
// note or reply; anyone resolves, reopens or sets a status; the latest
// status, list and profile win (ties go to the lower id, so every copy agrees).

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
  items: string[];
  by: string;
  at: number;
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
  shares: ShareInfo[];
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
  const shares = new Map<string, ShareInfo & { gone?: boolean }>();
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
        if (!prev || later({ at: e.at, id: e.id }, { at: prev.at, id: prev.ev })) lists.set(e.list.id, { ...e.list, items: [...e.list.items], by: e.by, at: e.at, ev: e.id });
        break;
      }
      case "unlist": {
        const prev = e.target ? lists.get(e.target) : undefined;
        if (prev && e.at >= prev.at) prev.gone = true;
        break;
      }
      case "share":
        if (e.share) shares.set(e.share.id, { ...e.share });
        break;
      case "unshare": {
        const s = e.target ? shares.get(e.target) : undefined;
        if (s) s.gone = true;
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
    shares: [...shares.values()].filter((s) => !s.gone).map(({ gone: _g, ...s }) => s),
    people: new Map([...people].map(([k, { id: _id, ...v }]) => [k, v])),
    byId,
    fixes: { groups, numbers }
  };
}

export function statusOf(state: ReviewState, media: string): Status {
  return state.status.get(media)?.value ?? "review";
}

export function openCount(state: ReviewState, media: string): number {
  return (state.notes.get(media) ?? []).filter((n) => !n.resolved).length;
}

/** Notes whose frame (or range) covers `frame`. */
export function notesAt(notes: Note[], frame: number, hold = 0): Note[] {
  return notes.filter((n) => frame >= n.frame && frame <= (n.frameEnd ?? n.frame + hold));
}

/** Drawings to show on a frame: a note's drawing stays for its range (or `hold` frames). */
export function drawingsAt(notes: Note[], frame: number, hold: number): Note[] {
  return notes.filter((n) => n.drawing.length > 0 && frame >= n.frame && frame <= (n.frameEnd ?? n.frame + hold));
}
