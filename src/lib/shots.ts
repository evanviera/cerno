import type { FileEntry, MediaItem, MediaKind, Shot } from "../types";

// Turns the files in a review folder into shots and versions, by name:
//   sh010_anim_v003.mov, sh010 anim v3.mp4, sh010_anim.v003.mov  -> shot "sh010_anim", version 3
//   Cut_2026-12-14_v69_reel2.mp4, Cut_2026-12-15_v70_full.mp4      -> shot "Cut", versions 69 and 70
//   sh010/comp.0001.png ... comp.0120.png                         -> one sequence
// A file with no version in its name is v1 of its own shot. Pure, so the
// browser build and the tests share it.

export const VIDEO_EXT = ["mov", "mp4", "m4v", "mxf", "avi", "mkv", "webm"];
export const IMAGE_EXT = ["png", "jpg", "jpeg", "tif", "tiff", "psd", "heic", "webp", "bmp", "dpx", "tga", "exr"];
/** Stills that can also be sequence frames. */
const SEQUENCE_EXT = ["png", "jpg", "jpeg", "tif", "tiff", "dpx", "tga", "exr"];

export function extOf(path: string): string {
  const name = path.split("/").pop() ?? path;
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
}

export function isMedia(path: string): boolean {
  const e = extOf(path);
  return VIDEO_EXT.includes(e) || IMAGE_EXT.includes(e);
}

function splitPath(path: string): { dir: string; name: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { dir: "", name: path } : { dir: path.slice(0, i), name: path.slice(i + 1) };
}

const VERSION = /(?:^|[\s._-])v(?:er(?:sion)?)?[\s._-]?(\d{1,4})(?=$|[\s._-])/i;
/** Dates in names (2026-12-15, 2026_12_15, 20261215, 261215): they change between versions, so they're not part of the shot. */
const DATE = /(?:^|[\s._-])(?:(?:19|20)\d{2}[-_.]?(?:0[1-9]|1[0-2])[-_.]?(?:0[1-9]|[12]\d|3[01])|\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?=$|[\s._-])/g;

const tidy = (s: string) => s.replace(/[\s._-]{2,}/g, (x) => x[0]).replace(/^[\s._-]+|[\s._-]+$/g, "");

/**
 * "sh010_anim_v003" -> { base: "sh010_anim", version: 3, digits: 3 }.
 * The first version in the name counts, and everything after it is a note
 * about that version: "Master_2026-12-15_v70_Reel_01_v09_h264" is version 70
 * of "Master" (its date dropped). With nothing before the version, the rest
 * of the name is the shot.
 */
export function parseVersion(stem: string): { base: string; version: number | null; digits: number } {
  const m = VERSION.exec(stem);
  if (!m) return { base: stem.trim(), version: null, digits: 0 };
  const start = m.index + (/^[\s._-]/.test(m[0]) ? 1 : 0);
  const before = tidy(stem.slice(0, start).replace(DATE, " "));
  const base = before || tidy(stem.slice(m.index + m[0].length).replace(DATE, " "));
  return { base: base || stem, version: Number(m[1]), digits: m[1].length };
}

/** "comp.0042.png" -> { prefix: "comp.", frame: 42, pad: 4, ext: "png" } */
export function parseFrameNumber(name: string): { prefix: string; frame: number; pad: number; ext: string } | null {
  const m = /^(.*?)(\d{2,8})\.([A-Za-z0-9]+)$/.exec(name);
  if (!m || !SEQUENCE_EXT.includes(m[3].toLowerCase())) return null;
  return { prefix: m[1], frame: Number(m[2]), pad: m[2].length, ext: m[3].toLowerCase() };
}

interface Draft {
  kind: MediaKind;
  paths: string[];
  name: string;
  dir: string;
  stem: string;
  size: number;
  mtime: number;
  local: boolean;
}

/** Group numbered stills (at least 3 in a row) into sequences; everything else stays one file. */
export function groupFiles(files: FileEntry[]): Draft[] {
  const out: Draft[] = [];
  const seqs = new Map<string, { frame: number; f: FileEntry; pad: number }[]>();
  for (const f of files) {
    if (!isMedia(f.path)) continue;
    const { dir, name } = splitPath(f.path);
    const fn = parseFrameNumber(name);
    if (fn) {
      const key = `${dir}\u0000${fn.prefix}\u0000${fn.ext}`;
      const list = seqs.get(key) ?? [];
      list.push({ frame: fn.frame, f, pad: fn.pad });
      seqs.set(key, list);
      continue;
    }
    const ext = extOf(name);
    out.push({ kind: VIDEO_EXT.includes(ext) ? "video" : "image", paths: [f.path], name, dir, stem: name.slice(0, name.length - ext.length - 1), size: f.size, mtime: f.mtime, local: f.local });
  }
  for (const [key, list] of seqs) {
    const [dir, prefix, ext] = key.split("\u0000");
    list.sort((a, b) => a.frame - b.frame);
    if (list.length < 3) {
      for (const { f } of list) {
        const { name } = splitPath(f.path);
        out.push({ kind: "image", paths: [f.path], name, dir, stem: name.slice(0, name.length - ext.length - 1), size: f.size, mtime: f.mtime, local: f.local });
      }
      continue;
    }
    const pad = list[0].pad;
    const stem = prefix.replace(/[\s._-]+$/, "") || splitPath(dir).name || "sequence";
    out.push({
      kind: "sequence",
      paths: list.map((x) => x.f.path),
      name: `${prefix}${"#".repeat(pad)}.${ext}`,
      dir,
      stem,
      size: list.reduce((s, x) => s + x.f.size, 0),
      mtime: Math.max(...list.map((x) => x.f.mtime)),
      local: list.every((x) => x.f.local)
    });
  }
  return out;
}

/** Shot key for a media item: its folder plus its name without the version. */
export function shotKey(dir: string, base: string): string {
  return `${dir}/${base.toLowerCase()}`;
}

export function buildShots(files: FileEntry[], ids: Record<string, string> = {}): Shot[] {
  const shots = new Map<string, Shot>();
  for (const d of groupFiles(files)) {
    let { base, version, digits } = parseVersion(d.stem);
    // A sequence inside a version folder: shot/v003/comp.####.png
    if (version === null && d.kind === "sequence") {
      const parent = splitPath(d.dir);
      const pv = parseVersion(parent.name);
      if (pv.version !== null) {
        version = pv.version;
        digits = pv.digits;
        base = pv.base === parent.name ? splitPath(parent.dir).name || d.stem : pv.base;
        d.dir = parent.dir;
      }
    }
    const key = shotKey(d.dir, base);
    const shot = shots.get(key) ?? { key, name: base, dir: d.dir, versions: [] };
    const item: MediaItem = {
      id: ids[d.paths[0]] ?? "",
      kind: d.kind,
      paths: d.paths,
      name: d.name,
      shot: key,
      version: version ?? 1,
      label: version === null ? "v1" : `v${String(version).padStart(digits, "0")}`,
      size: d.size,
      mtime: d.mtime,
      local: d.local
    };
    shot.versions.push(item);
    shots.set(key, shot);
  }
  for (const s of shots.values()) {
    s.versions.sort((a, b) => a.version - b.version || a.mtime - b.mtime);
    // Two files claiming the same version: number them apart by time so both show.
    s.versions.forEach((v, i) => {
      const prev = s.versions[i - 1];
      if (prev && prev.version >= v.version && prev.label === v.label) v.label = `${v.label} (${i + 1})`;
    });
  }
  return [...shots.values()].sort((a, b) => a.dir.localeCompare(b.dir, undefined, { numeric: true }) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function latest(shot: Shot): MediaItem {
  return shot.versions[shot.versions.length - 1];
}

export function findMedia(shots: Shot[], id: string): { shot: Shot; item: MediaItem } | null {
  for (const shot of shots) for (const item of shot.versions) if (item.id === id) return { shot, item };
  return null;
}
