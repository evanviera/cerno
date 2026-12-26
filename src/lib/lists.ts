import type { LeftOut, MediaItem, MediaMeta, Shot } from "../types";
import type { EventBody } from "./events";
import type { ReviewList } from "./state";
import { latest } from "./shots.js";

// Review lists: an ordered set of versions for a meeting or a client. Pure.
//
// A list names its files by content id. A file that's online only and that
// nobody has prepared has no id yet, so it's named by where it is, "path:<file
// in the folder>", until the list is next changed after it got one.

const PATH = "path:";

/** What a list, or the screen, calls a file. Never empty. */
export const refOf = (item: MediaItem): string => item.id || PATH + item.paths[0];

export interface Hit {
  shot: Shot;
  item: MediaItem;
}

/** Finds files by what a list calls them. */
export function finder(shots: Shot[], metas: Record<string, MediaMeta> = {}): (ref: string) => Hit | null {
  const at = new Map<string, Hit>();
  const moved: [string, Hit][] = [];
  for (const shot of shots)
    for (const item of shot.versions) {
      const hit = { shot, item };
      if (item.id) at.set(item.id, hit);
      for (const p of [item.paths[0], ...(item.copies ?? [])]) if (p) at.set(PATH + p, hit);
      const from = item.id ? metas[item.id]?.source.path : undefined;
      if (from) moved.push([PATH + from, hit]);
    }
  // Moved since it was prepared: its review copies say where it was then.
  for (const [ref, hit] of moved) if (!at.has(ref)) at.set(ref, hit);
  return (ref) => at.get(ref) ?? null;
}

/** 0.7 and older added a file without an id as "", which then matched every such file. */
export const cleanItems = (items: unknown): string[] => (Array.isArray(items) ? [...new Set(items.filter((x): x is string => typeof x === "string" && x !== ""))] : []);

type Content = Pick<ReviewList, "name" | "items">;

/**
 * A change to a list that someone else may have changed meanwhile. `was` is
 * what its author saw and `next` what they made of it; `now` is the list as
 * it stands. Both people's additions and removals count, in the author's order.
 */
export function mergeList(now: Content, was: Content, next: Content): Content {
  const name = next.name !== was.name ? next.name : now.name;
  if (now.items.join("\n") === was.items.join("\n")) return { name, items: next.items };
  const items = next.items.filter((x) => now.items.includes(x) || !was.items.includes(x));
  now.items.forEach((x, i) => {
    if (was.items.includes(x) || items.includes(x)) return;
    // Someone else's addition goes after what it came after.
    const before = now.items.slice(0, i).reverse().find((y) => items.includes(y));
    items.splice(before === undefined ? 0 : items.indexOf(before) + 1, 0, x);
  });
  return { name, items };
}

/** The event that makes `list` into this. */
export function changeList(list: ReviewList, to: Partial<Content>): EventBody {
  return { kind: "list", list: { id: list.id, name: to.name ?? list.name, items: to.items ?? list.items, was: { name: list.name, items: list.items } } };
}

export interface ListEntry {
  ref: string;
  /** Null when it isn't in the folder now, or can't be reviewed. */
  hit: Hit | null;
  /** Why it can't be reviewed. */
  leftOut?: LeftOut;
  /** A later version of the same shot that isn't in the list. */
  newer?: MediaItem;
}

/** A list's files in its order, each once. */
export function entriesOf(items: string[], find: (ref: string) => Hit | null, leftOut: LeftOut[] = []): ListEntry[] {
  const hits = items.map((ref) => ({ ref, hit: find(ref) }));
  const inIt = new Set(hits.flatMap(({ hit }) => (hit ? [hit.item] : [])));
  const seen = new Set<MediaItem>();
  const out: ListEntry[] = [];
  for (const { ref, hit } of hits) {
    if (!hit) {
      out.push({ ref, hit, leftOut: leftOut.find(({ item }) => ref === item.id || ref === PATH + item.paths[0]) });
      continue;
    }
    if (seen.has(hit.item)) continue;
    seen.add(hit.item);
    const last = latest(hit.shot);
    out.push({ ref, hit, newer: inIt.has(last) ? undefined : last });
  }
  return out;
}

/** An entry's file name, for one that isn't there any more, if the list knows it. */
export const nameOfRef = (ref: string): string | null => (ref.startsWith(PATH) ? ref.split("/").pop()!.replace(PATH, "") : null);

/** What to save for these entries: ids, now that files may have one. */
export const refsOf = (entries: ListEntry[]): string[] => entries.map((e) => (e.hit ? refOf(e.hit.item) : e.ref));

/** Move one to before `to` (the length: to the end). */
export function moveTo<T>(all: T[], from: number, to: number): T[] {
  const rest = all.filter((_, i) => i !== from);
  rest.splice(from < to ? to - 1 : to, 0, all[from]);
  return rest;
}

/** A list's versions as a client gets them: in the list's order, with versions of one shot together, oldest first. */
export function sendOrder(entries: ListEntry[]): MediaItem[] {
  const shots = new Map<Shot, Set<MediaItem>>();
  for (const { hit } of entries) if (hit) shots.set(hit.shot, (shots.get(hit.shot) ?? new Set()).add(hit.item));
  return [...shots].flatMap(([shot, items]) => shot.versions.filter((v) => items.has(v)));
}
