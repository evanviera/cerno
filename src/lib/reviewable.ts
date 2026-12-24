import type { LeftOut, MediaCheck, MediaItem, MediaMeta, ProxyProgress, QueuedJob, Shot } from "../types";

// Only files that can be reviewed are listed. A movie is checked for a
// picture before it shows up (sound-only MXF tracks and .mov stems, and files
// ffprobe can't read, are left out); anything whose review copy failed sits
// with them until it's tried again. Verdicts are kept on this computer by
// content id, so each file is checked once.

/** "2": with running times, since 0.3. Verdicts from before are checked again, once. */
const KEY = "cerno:checked2";
/** Plenty for many folders; the oldest go first. */
const MAX_KEPT = 20_000;

export function loadChecks(): Record<string, MediaCheck> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, [MediaCheck["verdict"], string?, number?]>;
    const out: Record<string, MediaCheck> = {};
    for (const [id, [verdict, reason, seconds]] of Object.entries(raw)) out[id] = { id, verdict, reason: reason || undefined, seconds };
    return out;
  } catch {
    return {};
  }
}

/** Only lasting answers are kept: not "offline" or "missing", which change by themselves. */
export function saveChecks(checks: Record<string, MediaCheck>): void {
  const keep = Object.values(checks).filter((c) => c.verdict === "ok" || c.verdict === "no-picture" || c.verdict === "unreadable");
  const raw: Record<string, [string, string?, number?]> = {};
  for (const c of keep.slice(-MAX_KEPT)) raw[c.id] = c.seconds !== undefined ? [c.verdict, c.reason ?? "", c.seconds] : c.reason ? [c.verdict, c.reason] : [c.verdict];
  try {
    localStorage.setItem(KEY, JSON.stringify(raw));
  } catch {
    // full; checking again next time is fine
  }
}

/** Running times, as far as they're known: from review copies, else from the check. */
export function runningTimes(metas: Record<string, MediaMeta>, checks: Record<string, MediaCheck>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of Object.values(checks)) if (c.seconds) out[c.id] = c.seconds;
  for (const m of Object.values(metas)) if (m.kind !== "image") out[m.id] = (m.frames * m.fps[1]) / m.fps[0];
  return out;
}

/** A local movie with no review copy yet, and no verdict: it needs checking before it's listed. */
export function needsCheck(v: MediaItem, metas: Record<string, MediaMeta>, checks: Record<string, MediaCheck>): boolean {
  return v.kind === "video" && v.local && !!v.id && !metas[v.id] && !checks[v.id];
}

/** Sync apps round dates to the second. */
const SAME_DATE_MS = 2000;

/**
 * Whether an item is the very file its review copies were made from. An id
 * covers a file's size and its two ends, so another file with the same id (a
 * sequence with one frame rendered again, a copy) needs reading through to be
 * sure (src-tauri/src/hash.rs, which decides the same way). Copies made before
 * 0.4 don't say the file's date: then one no newer than they are.
 */
export function isSource(d: { paths: string[]; size: number; mtime: number }, meta: MediaMeta): boolean {
  const s = meta.source;
  if (s.path !== d.paths[0] || s.size !== d.size) return false;
  return s.mtime !== undefined ? Math.abs(s.mtime - d.mtime) < SAME_DATE_MS : d.mtime <= meta.madeAt;
}

/** Work on copies that already play: adding a scrub copy or a waveform, or putting their color right. */
export type Upgrade = "scrub" | "wave" | "color";

/** What's in line that someone is waiting for: not upgrades. */
export function newCopies(queue: QueuedJob[]): QueuedJob[] {
  return queue.filter((j) => !["scrub", "wave", "color"].includes(j.kind));
}

export interface Split {
  shots: Shot[];
  leftOut: LeftOut[];
  /** Movies not listed yet because they're being checked. */
  checking: number;
}

export function splitReviewable(all: Shot[], metas: Record<string, MediaMeta>, checks: Record<string, MediaCheck>, progress: Record<string, ProxyProgress>, hideUnchecked: boolean): Split {
  const leftOut: LeftOut[] = [];
  let checking = 0;
  const keep = (v: MediaItem): boolean => {
    if (!v.id || metas[v.id]) return true;
    const p = progress[v.id];
    if (p?.state === "not-media") return leftOut.push({ item: v, why: "no-picture" }) < 0;
    if (p?.state === "failed") return leftOut.push({ item: v, why: "failed", reason: p.error }) < 0;
    const c = checks[v.id];
    if (c?.verdict === "no-picture" || c?.verdict === "unreadable") return leftOut.push({ item: v, why: c.verdict, reason: c.reason }) < 0;
    if (hideUnchecked && needsCheck(v, metas, checks)) {
      checking += 1;
      return false;
    }
    return true;
  };
  const shots: Shot[] = [];
  for (const s of all) {
    const versions = s.versions.filter(keep);
    if (versions.length === s.versions.length) shots.push(s);
    else if (versions.length) shots.push({ ...s, versions });
  }
  return { shots, leftOut, checking };
}

/** Time left while making a review copy, from how fast it has gone so far. */
export class Eta {
  private first = new Map<string, { t: number; pct: number }>();

  /** Seconds left, or undefined until it's had a few seconds to tell. */
  update(id: string, pct: number, now: number): number | undefined {
    const f = this.first.get(id);
    if (!f || pct < f.pct) {
      this.first.set(id, { t: now, pct });
      return undefined;
    }
    const dt = (now - f.t) / 1000;
    const done = pct - f.pct;
    if (dt < 3 || done <= 0.005) return undefined;
    return Math.max(0, (dt / done) * (1 - pct));
  }

  forget(id: string): void {
    this.first.delete(id);
  }
}

/** "5.4 GB", "820 MB". */
export function sizeLabel(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1).replace(/\.0$/, "")} GB`;
  return `${bytes > 0 ? Math.max(1, Math.round(bytes / 1024 ** 2)) : 0} MB`;
}

/** Like sizeLabel, with "812 KB" for small files. */
export const fileSize = (n: number) => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : sizeLabel(n));

/** "about 3 min left", "under a minute left", "1 h 20 min left". */
export function etaLabel(seconds: number | undefined): string {
  if (seconds === undefined) return "";
  if (seconds < 60) return "under a minute left";
  const min = Math.round(seconds / 60);
  if (min < 60) return `about ${min} min left`;
  return `about ${Math.floor(min / 60)} h ${min % 60} min left`;
}
