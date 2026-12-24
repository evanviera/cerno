import type { MediaItem, Shot } from "../types";
import type { EventBody } from "./events";
import { readName } from "./names.js";
import { trailKey } from "./versions.js";

// What people say about versions, as events for the team's folder. A
// correction names the files (by content id, so renames keep it) and, where a
// whole name is meant, the name's trail, so later versions follow along.
// Nothing on disk is renamed or moved.

const everything = (versions: MediaItem[]) => [...new Set([...versions.map((v) => v.id).filter(Boolean), ...versions.flatMap((v) => (v.trail ? [trailKey(v.trail)] : []))])];

const put = (id: string, name: string, items: string[]): EventBody => ({ kind: "group", list: { id, name, items } });

/** `other`'s files are versions of `shot`. */
export function combine(shot: Shot, other: Shot): EventBody[] {
  return [put(shot.key, shot.name, everything([...shot.versions, ...other.versions]))];
}

/** Yes, this is its own shot (the answer "Different" to a Maybe). */
export function keepApart(shot: Shot): EventBody[] {
  return [put(shot.key, shot.name, everything(shot.versions))];
}

/** Undo: these shots as they were before a change. */
export function putBack(shots: Shot[]): EventBody[] {
  return shots.map((s) => (s.fixed ? put(s.key, s.name, everything(s.versions)) : put("", "", everything(s.versions))));
}

const stemOf = (item: MediaItem) => item.name.replace(/\.[^.]+$/, "").replace(/[\s._-]*#+$/, "");

/** `item` isn't a version of `shot`: a shot of its own, and later files named like it go there too. */
export function separate(shot: Shot, item: MediaItem): EventBody[] {
  const key = `own:${Math.random().toString(16).slice(2, 10)}${Date.now().toString(16)}`;
  const rest = shot.versions.filter((v) => v !== item);
  if (rest.some((v) => v.trail === item.trail)) return [put(key, stemOf(item), [item.id])];
  const n = readName(stemOf(item));
  const name = [n.base, n.partText].filter(Boolean).join(" · ");
  // Two shots with one name would be hard to tell apart.
  return [put(key, name === shot.name ? stemOf(item) : name, everything([item])), put(shot.key, shot.name, everything(rest))];
}

/** Forget what people said about these files. */
export function automatic(shot: Shot): EventBody[] {
  return [put("", "", everything(shot.versions)), ...shot.versions.filter((v) => v.numbered).map((v): EventBody => ({ kind: "number", media: v.id, text: "" }))];
}

/** "12" or "12.2"; empty for the number in the file's name. */
export function setNumber(item: MediaItem, text: string): EventBody[] {
  return [{ kind: "number", media: item.id, text: text.trim().replace(/^v\s*/i, "") }];
}

/** Other shots, the most alike first (the same shot code, then words in common); score 0 has nothing in common. */
export function alike(shot: Shot, shots: Shot[]): { shot: Shot; score: number }[] {
  const words = (s: Shot) => new Set([...readName(s.base ?? s.name).key, ...readName(s.part ?? "").key]);
  const mine = words(shot);
  const score = (s: Shot) => {
    const theirs = words(s);
    const common = [...theirs].filter((w) => w && mine.has(w));
    return common.reduce((n, w) => n + (/\d{2}/.test(w) ? 3 : 1), 0) / Math.max(mine.size, theirs.size);
  };
  return shots
    .filter((s) => s.key !== shot.key)
    .map((s) => ({ shot: s, score: score(s) }))
    .sort((a, b) => b.score - a.score);
}
