// Frame numbers are the truth; timecode is for display. Handles 23.976
// (non-drop) and 29.97 / 59.94 drop-frame, where frame numbers 00 and 01
// (or 00–03) are skipped each minute except every tenth.

export function fpsValue(fps: [number, number]): number {
  return fps[1] ? fps[0] / fps[1] : 24;
}

/** Nominal (rounded) rate used for counting: 23.976 counts as 24. */
export function nominal(fps: [number, number]): number {
  return Math.round(fpsValue(fps));
}

export function isDropFrameRate(fps: [number, number]): boolean {
  const v = fpsValue(fps);
  return Math.abs(v - 29.97) < 0.01 || Math.abs(v - 59.94) < 0.01;
}

/** `drop`: count it as drop-frame. Written with a semicolon it is; with colons a 29.97 file can be either, and is non-drop unless you say. */
export function parseTimecode(tc: string, fps: [number, number], drop = tc.includes(";")): number | null {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})[:;.](\d{2})$/.exec(tc.trim());
  if (!m) return null;
  const [h, mi, s, f] = m.slice(1).map(Number);
  const n = nominal(fps);
  let total = ((h * 60 + mi) * 60 + s) * n + f;
  if (drop && isDropFrameRate(fps)) {
    const skipped = n === 60 ? 4 : 2;
    const minutes = h * 60 + mi;
    total -= skipped * (minutes - Math.floor(minutes / 10));
  }
  return total;
}

/** Frame count since 00:00:00:00 -> timecode. */
export function framesToTimecode(frames: number, fps: [number, number], dropFrame = isDropFrameRate(fps)): string {
  const n = nominal(fps);
  let f = Math.max(0, Math.round(frames));
  if (dropFrame) {
    const drop = n === 60 ? 4 : 2;
    const perTen = n * 600 - drop * 9;
    const perMinute = n * 60 - drop;
    const tens = Math.floor(f / perTen);
    let rem = f % perTen;
    let add = drop * 9 * tens;
    if (rem > drop) add += drop * Math.floor((rem - drop) / perMinute);
    f += add;
  }
  const ff = f % n;
  const ss = Math.floor(f / n) % 60;
  const mm = Math.floor(f / (n * 60)) % 60;
  const hh = Math.floor(f / (n * 3600)) % 24;
  const p = (v: number) => String(v).padStart(2, "0");
  return `${p(hh)}:${p(mm)}:${p(ss)}${dropFrame ? ";" : ":"}${p(ff)}`;
}

/** Timecode of frame `index` (0-based) in a clip that starts at `start`. */
export function timecodeAt(index: number, fps: [number, number], start?: string, dropFrame?: boolean): string {
  const base = start ? parseTimecode(start, fps) ?? 0 : 0;
  return framesToTimecode(base + index, fps, dropFrame ?? (start ? start.includes(";") : isDropFrameRate(fps)));
}

/** "01:00:10:12–12:04": a range, its end without the part it shares with the start (whole pairs, seconds and frames always). */
export function timecodeRange(from: number, to: number, fps: [number, number], start?: string): string {
  const a = timecodeAt(from, fps, start);
  const b = timecodeAt(to, fps, start);
  const cut = a.slice(0, 6) === b.slice(0, 6) ? 6 : a.slice(0, 3) === b.slice(0, 3) ? 3 : 0;
  return `${a}–${b.slice(cut)}`;
}

/** The same moment in a version with another frame rate. */
export function sameMoment(frame: number, from: [number, number], to: [number, number]): number {
  return Math.round((frame / fpsValue(from)) * fpsValue(to));
}

/** "1:04" style duration for lists. */
export function shortDuration(frames: number, fps: [number, number]): string {
  const secs = frames / fpsValue(fps);
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** "24", "23.976", "29.97" */
export function fpsLabel(fps: [number, number]): string {
  const v = fpsValue(fps);
  return Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, "");
}
