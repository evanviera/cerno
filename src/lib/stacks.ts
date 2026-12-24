import type { MediaItem, Shot } from "../types";

// The shot list's stacks: a shot with several versions opens to show its
// files. Pure, so names and orders can be tested.

const stem = (name: string) => name.replace(/\.[^.]+$/, "");

/** Names up to this long fit the list as it opens. */
const FITS = 32;

/** Each file's name from where it starts to differ from the others: "…v069_ROUGH.mov", "…v070_COMP.mov". Cut only between words, and only when some name is too long for the list. */
export function shortNames(names: string[]): string[] {
  if (names.length < 2 || names.every((n) => n.length <= FITS)) return names;
  const first = names[0];
  let same = 0;
  while (same < first.length && names.every((n) => n[same] === first[same])) same += 1;
  // A date stays whole: "…2026-12-15_v071", not "…15_v071".
  while (same > 0 && !/(?:[\s._]|\D-)$/.test(first.slice(0, same))) same -= 1;
  // Never down to nothing: two files with one name in two folders keep it.
  if (same < 8 || names.some((n) => stem(n).length <= same)) return names;
  return names.map((n) => `…${n.slice(same)}`);
}

export const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");

/** A row of the Files view: every file in the folder, copies too. */
export interface FileRow {
  shot: Shot;
  item: MediaItem;
  /** This file: the item's own, or a copy of it in another folder. */
  path: string;
  copy: boolean;
}

/** Every file by folder and name, exactly as it is on disk. */
export function everyFile(shots: Shot[]): FileRow[] {
  const rows = shots.flatMap((shot) =>
    shot.versions.flatMap((item) => [
      { shot, item, path: item.kind === "sequence" ? `${folderOf(item.paths[0])}/${item.name}`.replace(/^\//, "") : item.paths[0], copy: false },
      ...(item.copies ?? []).map((path) => ({ shot, item, path, copy: true }))
    ])
  );
  const order = new Intl.Collator(undefined, { numeric: true });
  return rows.sort((a, b) => order.compare(folderOf(a.path), folderOf(b.path)) || order.compare(a.path, b.path));
}
