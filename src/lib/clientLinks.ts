import type { MediaItem, Shot } from "../types";
import type { ClientLink, ReviewState } from "./state";
import type { Opens } from "./share";
import { findMedia } from "./shots.js";

// What the Client links page shows: each link the team ever made in this
// project, what's in it, whether it still works, and what clients wrote there.

export interface LinkVersion {
  id: string;
  /** Null when the file isn't in the folder any more. */
  shot: Shot | null;
  item: MediaItem | null;
  /** Clients' notes and replies on it, through this link. */
  notes: number;
}

export interface LinkRow {
  link: ClientLink;
  ended: null | { why: "expired" | "down"; at: number; name?: string };
  versions: LinkVersion[];
  notes: number;
  /** Who wrote them. */
  names: string[];
}

/** `from`: which link each client event came through (useProject). */
export function linkRows(state: ReviewState, shots: Shot[], from: Map<string, string>, now: number): { working: LinkRow[]; ended: LinkRow[] } {
  const count = new Map<string, Map<string, number>>();
  const names = new Map<string, Set<string>>();
  const add = (event: string, media: string, name: string) => {
    const link = from.get(event);
    if (!link) return;
    const by = count.get(link) ?? new Map<string, number>();
    by.set(media, (by.get(media) ?? 0) + 1);
    count.set(link, by);
    names.set(link, (names.get(link) ?? new Set()).add(name));
  };
  for (const n of state.byId.values()) {
    if (n.client) add(n.id, n.media, n.name);
    for (const r of n.replies) if (r.client) add(r.id, n.media, r.name);
  }
  const rows = state.links.map((link): LinkRow => {
    const by = count.get(link.id);
    const versions = link.media.map((id) => ({ id, shot: null, item: null, ...findMedia(shots, id), notes: by?.get(id) ?? 0 }));
    const ended = link.down ? { why: "down" as const, at: link.down.at, name: link.down.name } : link.expires <= now ? { why: "expired" as const, at: link.expires } : null;
    return { link, ended, versions, notes: versions.reduce((t, v) => t + v.notes, 0), names: [...(names.get(link.id) ?? [])] };
  });
  const newest = (a: number, b: number) => b - a;
  return {
    working: rows.filter((r) => !r.ended).sort((a, b) => newest(a.link.at, b.link.at)),
    ended: rows.filter((r) => r.ended).sort((a, b) => newest(a.ended!.at, b.ended!.at))
  };
}

const day = (at: number) => new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });

/** "today at 3:12 PM", "Dec 24". */
export function whenLabel(at: number, now: number): string {
  const same = new Date(at).toDateString() === new Date(now).toDateString();
  return same ? `today at ${new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : `on ${day(at)}`;
}

/** "Works until Jan 7, 13 more days". */
export function untilLabel(expires: number, now: number): string {
  const hours = Math.max(1, Math.round((expires - now) / 3_600_000));
  const days = Math.round(hours / 24);
  return `Works until ${day(expires)}, ${hours < 36 ? `${hours} more ${hours === 1 ? "hour" : "hours"}` : `${days} more days`}`;
}

/** Whether the client has looked: undefined while asking, null for links made before openings were counted. */
export function openedLabel(opens: Opens | null | undefined, now: number): string {
  if (opens === undefined) return "";
  if (opens === null) return "Made before Cerno counted openings";
  if (!opens.count) return "Not opened yet";
  if (opens.partial) return `Last opened ${whenLabel(opens.last, now)}`;
  return opens.count === 1 ? `Opened once, ${whenLabel(opens.last, now)}` : `Opened ${opens.count} times, last ${whenLabel(opens.last, now)}`;
}
