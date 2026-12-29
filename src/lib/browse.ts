import type { MediaItem, Shot } from "../types";
import { openCount, shownStatus, type Note, type ReviewState, type ShownStatus } from "./state.js";
import { everyFile, folderOf } from "./stacks.js";
import { latest } from "./shots.js";

// Finding files in the list on the left: search, filters, and the order they
// come in. Pure.

export interface Filter {
  /** Any of these; none: every status. */
  status: ShownStatus[];
  /** Its review copy is here, or isn't made yet. */
  copy: "ready" | "waiting" | null;
  notes: "open" | "new" | null;
  type: "movie" | "still" | null;
  /** Changed in the last so many days (1: today). */
  days: number | null;
}

export const NO_FILTER: Filter = { status: [], copy: null, notes: null, type: null, days: null };

/** What the list comes sorted by. */
export type Order = "folder" | "recent" | "name";

/** What filters ask about a file. */
export interface Facts {
  status: (item: MediaItem) => ShownStatus;
  ready: (id: string) => boolean;
  /** Has notes that aren't resolved. */
  open: (item: MediaItem) => boolean;
  /** Has notes you haven't seen. */
  unread: (item: MediaItem) => boolean;
  /** Its notes, for search. */
  notes: (item: MediaItem) => Note[];
}

export const factsOf = (state: ReviewState, ready: Facts["ready"], unread: Facts["unread"]): Facts => ({
  ready,
  unread,
  status: (v) => shownStatus(state, v.id),
  open: (v) => openCount(state, v.id) > 0,
  notes: (v) => (v.id && state.notes.get(v.id)) || []
});

/** One row: a file with its versions folded in, or a file on its own. */
export interface Row {
  shot: Shot;
  /** The latest of `versions`. */
  item: MediaItem;
  versions: MediaItem[];
}

const DAY = 86_400_000;
export const startOfDay = (t: number) => new Date(t).setHours(0, 0, 0, 0);

const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);
const nameText = (row: Row, v: MediaItem) => [row.shot.name, v.label, v.name, v.paths[0], ...(v.copies ?? [])].join("\n").toLowerCase();

/** The note that brings a file up in a search its name doesn't match: the latest version's first. */
export function foundNote(row: Row, query: string, notes: Facts["notes"]): Note | null {
  const words = wordsOf(query);
  if (!words.length || row.versions.some((v) => words.every((w) => nameText(row, v).includes(w)))) return null;
  for (const v of [...row.versions].reverse()) {
    const name = nameText(row, v);
    for (const n of notes(v)) {
      const said = [n.name, n.text, ...n.replies.map((r) => r.text)].join("\n").toLowerCase();
      if (words.some((w) => said.includes(w)) && words.every((w) => said.includes(w) || name.includes(w))) return n;
    }
  }
  return null;
}

/** Every word has to be somewhere in the name, the folder or one of its notes, in any order. */
export function matchesQuery(row: Row, query: string, notes: Facts["notes"]): boolean {
  const words = wordsOf(query);
  return !words.length || row.versions.some((v) => words.every((w) => nameText(row, v).includes(w))) || !!foundNote(row, query, notes);
}

/** Status, copy, type and date go by the latest version; notes count on any of them. */
export function matchesFilter({ item, versions }: Row, f: Filter, facts: Facts, now = Date.now()): boolean {
  if (f.status.length && !f.status.includes(facts.status(item))) return false;
  if (f.copy && (f.copy === "ready") !== facts.ready(item.id)) return false;
  if (f.type && (f.type === "still") !== (item.kind === "image")) return false;
  if (f.days && item.mtime < startOfDay(now) - (f.days - 1) * DAY) return false;
  if (f.notes === "open" && !versions.some(facts.open)) return false;
  if (f.notes === "new" && !versions.some(facts.unread)) return false;
  return true;
}

export interface Look {
  query: string;
  filter: Filter;
  order: Order;
  /** Versions of one thing share a row. */
  group: boolean;
}

export function rowsOf(shots: Shot[], look: Look, facts: Facts, now = Date.now()): Row[] {
  const all: Row[] = look.group
    ? shots.map((shot) => ({ shot, item: latest(shot), versions: shot.versions }))
    : everyFile(shots)
        .filter((r) => !r.copy)
        .map(({ shot, item }) => ({ shot, item, versions: [item] }));
  const rows = all.filter((r) => matchesQuery(r, look.query, facts.notes) && matchesFilter(r, look.filter, facts, now));
  if (look.order === "recent") rows.sort((a, b) => b.item.mtime - a.item.mtime);
  if (look.order === "name") {
    const order = new Intl.Collator(undefined, { numeric: true });
    const name = (r: Row) => (look.group ? r.shot.name : r.item.name);
    rows.sort((a, b) => order.compare(name(a), name(b)));
  }
  return rows;
}

/** The folder a row is listed under. */
export const folderOfRow = (row: Row, group: boolean) => (group ? row.shot.dir : folderOf(row.item.paths[0] ?? ""));

/** "Today", "Yesterday", "Tuesday", "Jan 12": what recent files are listed under. */
export function dayLabel(t: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(t)) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const d = new Date(t);
  if (days < 7) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) });
}

export const STATUS_NAMES: Record<ShownStatus, string> = { none: "No status", review: "In review", changes: "Needs changes", approved: "Approved" };

export interface Chip {
  key: string;
  label: string;
  /** The filter without it. */
  without: Filter;
}

/** What's filtered now, in words, each to be taken off. */
export function chipsOf(f: Filter): Chip[] {
  const out: Chip[] = f.status.map((s) => ({ key: s, label: STATUS_NAMES[s], without: { ...f, status: f.status.filter((x) => x !== s) } }));
  if (f.copy) out.push({ key: "copy", label: f.copy === "ready" ? "Ready to watch" : "Not prepared", without: { ...f, copy: null } });
  if (f.notes) out.push({ key: "notes", label: f.notes === "open" ? "Open notes" : "New notes", without: { ...f, notes: null } });
  if (f.type) out.push({ key: "type", label: f.type === "movie" ? "Movies" : "Stills", without: { ...f, type: null } });
  if (f.days) out.push({ key: "days", label: f.days === 1 ? "Changed today" : `Last ${f.days} days`, without: { ...f, days: null } });
  return out;
}
