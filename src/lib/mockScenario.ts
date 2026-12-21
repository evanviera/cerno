import type { FileEntry, MediaCheck, ProxyProgress, QueuedJob } from "../types";

// For the browser build's tests and screenshots: with localStorage
// "cerno:mock:scenario" = "pending" (or ?scenario=pending), the demo folder
// also holds movies with no review copy yet, a sound-only file and a broken
// one, and a pretend maker works through the line.

const EXTRA: { file: FileEntry; id: string; verdict: MediaCheck["verdict"]; reason?: string }[] = [
  { file: { path: "sh040/sh040_comp_v001.mov", size: 900_000_000, mtime: 1797340000000, local: true }, id: "aa00000000000001", verdict: "ok" },
  { file: { path: "sh050/sh050_bg_v001.mov", size: 300_000_000, mtime: 1797340000000, local: true }, id: "aa00000000000002", verdict: "ok" },
  { file: { path: "sh060/sh060_crowd_v001.mov", size: 1_400_000_000, mtime: 1797340000000, local: true }, id: "aa00000000000005", verdict: "ok" },
  { file: { path: "sound/temp_vo_v001.mov", size: 4_000_000, mtime: 1797340000000, local: true }, id: "aa00000000000003", verdict: "no-picture", reason: "This file has no picture Cerno can read." },
  { file: { path: "sound/broken_v001.mov", size: 1_000, mtime: 1797340000000, local: true }, id: "aa00000000000004", verdict: "unreadable", reason: "moov atom not found" }
];

export function scenario(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("scenario") ?? localStorage.getItem("cerno:mock:scenario");
}

export function extraFiles(): FileEntry[] {
  return scenario() === "pending" ? EXTRA.map((e) => e.file) : [];
}

export function extraIds(): Record<string, string> {
  return scenario() === "pending" ? Object.fromEntries(EXTRA.map((e) => [e.file.path, e.id])) : {};
}

export function mockChecks(items: { id: string; path: string }[]): MediaCheck[] {
  return items.map(({ id }) => {
    const e = EXTRA.find((x) => x.id === id);
    return { id, verdict: e?.verdict ?? "ok", reason: e?.reason };
  });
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
