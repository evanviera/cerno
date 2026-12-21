import type { FileEntry, MediaItem, Shot } from "../types";
import { takeDate } from "./names.js";
import { groupVersions, type Draft, type Fixes } from "./versions.js";

// Turns the files in a review folder into shots and versions:
//   sh010/comp.0001.png ... comp.0120.png  -> one sequence
//   everything else                        -> one file each
// lib/names reads each name, and lib/versions decides which files are versions
// of one shot. Pure, so the browser build and the tests share it.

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

/** "comp.0042.png" -> { prefix: "comp.", frame: 42, pad: 4, ext: "png" } */
export function parseFrameNumber(name: string): { prefix: string; frame: number; pad: number; ext: string } | null {
  const m = /^(.*?)(\d{2,8})\.([A-Za-z0-9]+)$/.exec(name);
  if (!m || !SEQUENCE_EXT.includes(m[3].toLowerCase())) return null;
  // "sh010_v003.png" is version 3 and "key_20261215.png" has a date: neither is a frame.
  if (/(?:^|[\s._-]|\d)v(?:er(?:sion)?)?[\s._-]?$/i.test(m[1]) || takeDate(name.slice(0, name.length - m[3].length - 1)).date) return null;
  return { prefix: m[1], frame: Number(m[2]), pad: m[2].length, ext: m[3].toLowerCase() };
}

/** Frames of one sequence, or stills that happen to be numbered ("sh_010", "sh_020"; "concept_01" to "concept_05")? */
function isSequence(list: { frame: number; pad: number }[]): boolean {
  if (list.length < 3) return false;
  const inARow = list.filter((x, i) => i > 0 && x.frame - list[i - 1].frame === 1).length;
  if (inARow < (list.length - 1) / 2) return false;
  return list[0].pad >= 3 || list.length >= 24;
}

/** Group numbered stills into sequences; everything else stays one file. */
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
    if (!isSequence(list)) {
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

export function buildShots(files: FileEntry[], ids: Record<string, string> = {}, seconds: Record<string, number> = {}, fixes?: Fixes): Shot[] {
  return groupVersions(groupFiles(files), ids, seconds, fixes).shots;
}

export function latest(shot: Shot): MediaItem {
  return shot.versions[shot.versions.length - 1];
}

export function findMedia(shots: Shot[], id: string): { shot: Shot; item: MediaItem } | null {
  for (const shot of shots) for (const item of shot.versions) if (item.id === id) return { shot, item };
  return null;
}
