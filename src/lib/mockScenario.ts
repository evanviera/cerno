import type { CopyState } from "../ipc";
import type { FileEntry, MediaCheck, ProxyProgress, QueuedJob } from "../types";
import { zip } from "./zip.js";

// For the browser build's tests and screenshots: with localStorage
// "cerno:mock:scenario" = "pending" (or ?scenario=pending), the demo folder
// also holds movies with no review copy yet, a sound-only file and a broken
// one, and a pretend maker works through the line. "versions" adds files whose
// names make versions hard to tell; "lookalike" a new version that differs from
// the last one only in the middle. "cloud" keeps the demo's review copies online
// only until a live session fetches them. "long" adds a six-minute cut. "online"
// adds dated folders of cuts nobody has prepared, online only, so they have no
// id until they're downloaded.

const EXTRA: { file: FileEntry; id: string; verdict: MediaCheck["verdict"]; reason?: string }[] = [
  { file: { path: "sh040/sh040_comp_v001.mov", size: 900_000_000, mtime: 1797340000000, local: true }, id: "aa00000000000001", verdict: "ok" },
  { file: { path: "sh050/sh050_bg_v001.mov", size: 300_000_000, mtime: 1797340000000, local: true }, id: "aa00000000000002", verdict: "ok" },
  { file: { path: "sh060/sh060_crowd_v001.mov", size: 1_400_000_000, mtime: 1797340000000, local: true }, id: "aa00000000000005", verdict: "ok" },
  { file: { path: "sound/temp_vo_v001.mov", size: 4_000_000, mtime: 1797340000000, local: true }, id: "aa00000000000003", verdict: "no-picture", reason: "This file has no picture Cerno can read." },
  { file: { path: "sound/broken_v001.mov", size: 1_000, mtime: 1797340000000, local: true }, id: "aa00000000000004", verdict: "unreadable", reason: "moov atom not found" }
];

// "versions": delivery folders, a remark after the version, a reel, a copy, and one Cerno isn't sure about (no length: online only).
const MESSY: { path: string; id: string; seconds?: number; local?: boolean; size?: number }[] = [
  { path: "delivery/2026-12-18/TE_sh070_comp.v001.mov", id: "bb00000000000001", seconds: 4 },
  { path: "delivery/2026-12-21/TE_sh070_comp_v002_warmer.mov", id: "bb00000000000002", seconds: 4.2 },
  { path: "to client/TE_sh070_comp_v002_warmer.mov", id: "bb00000000000002", seconds: 4.2 },
  { path: "edits/2026-12-14/TwoEmbers_Cut_2026-12-14_v69_COMP_1920x1080.mov", id: "bb00000000000003", seconds: 5400 },
  { path: "edits/2026-12-15/TwoEmbers_Cut_2026-12-15_v70_COMP_1920x1080_Reel_01_v09.mov", id: "bb00000000000004", seconds: 1440 },
  { path: "edits/2026-12-15/TwoEmbers_Cut_2026-12-15_v71_COMP_1920x1080.mov", id: "bb00000000000005", seconds: 5520 },
  { path: "sh080/sh080_anim_v001.mov", id: "bb00000000000006", seconds: 3 },
  { path: "sh080/sh080_anim_v002_slower.mov", id: "", local: false },
  { path: "sh080/sh080_performance_v003.mov", id: "bb00000000000007", seconds: 3 }
];

export function scenario(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("scenario") ?? localStorage.getItem("cerno:mock:scenario");
}

// "lookalike": a v003 with the same size and ends as v002, so it has v002's id until it's read through.
const LOOKALIKE = { path: "sh020/sh020_light_v003.mov", like: "sh020/sh020_light_v002.mov", id: "cc00000000000001" };
let toldApart = false;

/** True once the look-alike has been found out, if it's among these. */
export function tellApart(paths: string[]): boolean {
  if (scenario() !== "lookalike" || !paths.includes(LOOKALIKE.path)) return false;
  toldApart = true;
  return true;
}

const LONG = { path: "qa/long_cut_v001.mov", id: "dd00000000000001" };

// "online": an editorial folder in the cloud. Three versions of one cut, and one of each of the others.
const ONLINE = ["2026-01-08/Lamplight_Feature_Roughcut_20260108_v1.mp4", "2026-01-09/Lamplight_Feature_Roughcut_20260109_v2.mp4", "2026-01-12/Lamplight_Feature_Roughcut_20260112_v3.mp4", "2026-01-12/Lamplight_SelectScenes_v01.mp4", "2026-01-13/Lamplight_Harbor_SoundTest_v01.mp4"];
const downloaded = new Set<string>();

/** Downloaded now: it's on this disk, and has an id. */
export function mockDownloaded(paths: string[]): void {
  for (const p of paths) downloaded.add(p);
}

export function extraFiles(): FileEntry[] {
  if (scenario() === "online") return ONLINE.map((path, i) => ({ path, size: 3_200_000_000 + i, mtime: 1797340000000 + i, local: downloaded.has(path) }));
  if (scenario() === "long") return [{ path: LONG.path, size: 900_000_000, mtime: 1797340000000, local: true }];
  if (scenario() === "lookalike") return [{ path: LOOKALIKE.path, size: 50_000_000, mtime: 1797340000000, local: true }];
  if (scenario() === "versions") return MESSY.map((m, i) => ({ path: m.path, size: 50_000_000 + parseInt(m.id.slice(-2) || "99", 16), mtime: 1797340000000 + i, local: m.local ?? true }));
  return scenario() === "pending" ? EXTRA.map((e) => e.file) : [];
}

export function extraIds(ids: Record<string, string>): Record<string, string> {
  if (scenario() === "online") return Object.fromEntries(ONLINE.map((p, i) => [p, downloaded.has(p) ? `ee0000000000000${i + 1}` : ""]));
  if (scenario() === "long") return { [LONG.path]: LONG.id };
  if (scenario() === "lookalike") return { [LOOKALIKE.path]: toldApart ? LOOKALIKE.id : ids[LOOKALIKE.like] };
  if (scenario() === "versions") return Object.fromEntries(MESSY.map((m) => [m.path, m.id]));
  return scenario() === "pending" ? Object.fromEntries(EXTRA.map((e) => [e.file.path, e.id])) : {};
}

export function mockChecks(items: { id: string; path: string }[]): MediaCheck[] {
  return items.map(({ id }) => {
    const e = EXTRA.find((x) => x.id === id);
    return { id, verdict: e?.verdict ?? "ok", reason: e?.reason, seconds: MESSY.find((m) => m.id === id)?.seconds };
  });
}

/** Where the demo's review copies are: here, or in the cloud until they're fetched ("cloud"). */
export function mockCloud(emit: (event: string, payload: unknown) => void) {
  const here = new Set<string>();
  let turn = 0;
  return {
    where: (ids: string[]): CopyState[] => ids.map((id) => (/^(aa|bb|cc|ee)/.test(id) ? "none" : scenario() === "cloud" && !here.has(id) ? "cloud" : "here")),
    async fetch(id: string): Promise<boolean> {
      const mine = ++turn;
      for (let i = 1; i <= 10; i += 1) {
        await new Promise((r) => setTimeout(r, 300));
        if (turn !== mine) return false;
        emit("copies", { path: id, pct: i / 10 });
      }
      here.add(id);
      return true;
    },
    stop: () => void (turn += 1)
  };
}

/** A pretend maker: works on the first job in line, slowly, and never finishes (there's no real file). */
export function mockMaker(emit: (event: string, payload: unknown) => void) {
  let line: QueuedJob[] = [];
  let current: { id: string; pct: number } | null = null;
  const tick = () => {
    if (!current && line.length) {
      current = { id: line.shift()!.id, pct: 0 };
      emit("queue", line);
    }
    if (current && current.pct < 0.42) {
      current.pct = Math.min(0.42, current.pct + 0.03);
      emit("proxy", { id: current.id, state: "making", pct: current.pct } satisfies ProxyProgress);
    }
  };
  window.setInterval(tick, 300);
  return {
    add(jobs: QueuedJob[]) {
      for (const j of jobs) {
        if (line.some((x) => x.id === j.id) || current?.id === j.id) continue;
        line.push({ id: j.id, kind: j.kind });
        emit("proxy", { id: j.id, state: "waiting" } satisfies ProxyProgress);
      }
      emit("queue", line);
    },
    prioritize(id: string) {
      const at = line.findIndex((x) => x.id === id);
      if (at < 0) return false;
      line = [line[at], ...line.filter((_, i) => i !== at)];
      emit("queue", line);
      return true;
    },
    order: () => line
  };
}

/** Every byte depends on where it is, so a piece in the wrong place shows. */
const known = (offset: number, length: number) => {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) out[i] = Math.imul(offset + i, 2654435761) >>> 24;
  return out;
};
let framesZip: Uint8Array | null = null;

/** Two files to send, the same bytes every time: a 70 MB "master" and a small one. And a folder of 24 frames, each starting at its number. */
export const mockPicked = {
  files: [
    { id: "master", path: "/demo/exports/Lamplight_master_v012.mov", name: "Lamplight_master_v012.mov", size: 70 * 1024 ** 2 + 123, mtime: 1797340000000, local: true },
    { id: "credits", path: "/demo/exports/Credits.pdf", name: "Credits.pdf", size: 40_000, mtime: 1797340000000, local: true }
  ],
  folder() {
    framesZip ??= zip([{ name: "sh010_comp/notes.txt", bytes: new Uint8Array(0) }, ...Array.from({ length: 24 }, (_, i) => ({ name: `sh010_comp/beauty/sh010_comp.${1001 + i}.exr`, bytes: known(1001 + i, 1_700_000 + i) }))]);
    return { id: "frames", path: "/demo/renders/sh010_comp", name: "sh010_comp.zip", size: framesZip.length, mtime: 0, local: true, files: 25 };
  },
  read(id: string, offset: number, length: number): Uint8Array {
    if (id === "frames") return framesZip!.slice(offset, offset + length);
    const size = this.files.find((f) => f.id === id)?.size ?? 0;
    return known(offset, Math.max(0, Math.min(length, size - offset)));
  }
};
