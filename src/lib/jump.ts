import { isDropFrameRate, parseTimecode } from "./timecode.js";

// What the person typed into "Go to": a frame number as shown (1-based), a
// step ("+24", "-10"), a timecode ("01:00:10:05", or "10:05" for the last
// fields), or seconds ("12s"). Returns a 0-based frame, or null.

export function parseJump(text: string, current: number, frames: number, fps: [number, number], startTc?: string): number | null {
  const t = text.trim().replace(/;/g, ":");
  if (!t) return null;
  const clamp = (f: number) => Math.max(0, Math.min(frames - 1, Math.round(f)));
  let m = /^([+-])\s*(\d+)$/.exec(t);
  if (m) return clamp(current + (m[1] === "+" ? 1 : -1) * Number(m[2]));
  m = /^(\d+(?:\.\d+)?)\s*s$/i.exec(t);
  if (m) return clamp((Number(m[1]) * fps[0]) / fps[1]);
  if (/^\d+$/.test(t)) return clamp(Number(t) - 1);
  if (/^\d{1,2}(:\d{1,2}){1,3}$/.test(t)) {
    const parts = t.split(":").map((p) => p.padStart(2, "0"));
    while (parts.length < 4) parts.unshift("00");
    // Typed with colons either way: it counts as the file's own timecode does.
    const at = parseTimecode(parts.join(":"), fps, startTc ? startTc.includes(";") : isDropFrameRate(fps));
    if (at === null) return null;
    // A timecode inside the source's own range counts from its start timecode.
    const start = startTc ? parseTimecode(startTc, fps) ?? 0 : 0;
    const rel = start && at >= start ? at - start : at;
    return clamp(rel);
  }
  return null;
}
