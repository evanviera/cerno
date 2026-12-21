import { useCallback, useEffect, useMemo } from "react";
import type { Backend } from "../ipc";
import type { MediaItem, Shot } from "../types";
import type { Note, ReviewState } from "../lib/state";
import { markRead, readMarks } from "../lib/prefs.js";
import { findMedia } from "../lib/shots.js";
import { mentionsMe, mentionsOf, teammates } from "../lib/mentions.js";

// Read marks (the blue dot on a shot with new notes), @mentions of you (an "@"
// on the shot, and a system notification when one arrives), and the team you
// can mention. All of it stays on this computer.

const TOLD = "cerno:mentioned";
const KEEP = 2000;
/** Older mentions found the first time are marked seen without a notification. */
const FRESH_MS = 3 * 24 * 3600 * 1000;

function loadTold(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(TOLD) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function saveTold(told: Set<string>) {
  localStorage.setItem(TOLD, JSON.stringify([...told].slice(-KEEP)));
}

function newestBy(list: Note[], ok: (by: string, text: string) => boolean): number {
  let newest = 0;
  for (const n of list) {
    if (ok(n.by, n.text)) newest = Math.max(newest, n.at);
    for (const r of n.replies) if (ok(r.by, r.text)) newest = Math.max(newest, r.at);
  }
  return newest;
}

interface Options {
  backend: Backend;
  state: ReviewState;
  shots: Shot[];
  me: string;
  myName: string;
  /** The version on screen, and its notes (seen once shown). */
  current: string | null;
  notes: Note[];
  notify: boolean;
}

export function useNoteMarks({ backend, state, shots, me, myName, current, notes, notify }: Options) {
  // Seen these notes.
  useEffect(() => {
    if (!current || !notes.length) return;
    markRead(current, Math.max(...notes.map((n) => Math.max(n.at, ...n.replies.map((r) => r.at)))));
  }, [current, notes]);
  const marks = useMemo(() => readMarks(), [state, current]); // eslint-disable-line react-hooks/exhaustive-deps

  const unread = useCallback(
    (v: MediaItem) => {
      const list = v.id ? state.notes.get(v.id) : undefined;
      return !!list && newestBy(list, (by) => by !== me) > (marks[v.id] ?? 0);
    },
    [state, me, marks]
  );
  const mentioned = useCallback(
    (v: MediaItem) => {
      const list = v.id ? state.notes.get(v.id) : undefined;
      return !!list && !!myName && newestBy(list, (by, text) => by !== me && mentionsMe(text, myName)) > (marks[v.id] ?? 0);
    },
    [state, me, myName, marks]
  );

  const team = useMemo(() => teammates(state, me, myName), [state, me, myName]);

  // A notification for each new mention (three at most at once).
  useEffect(() => {
    if (!myName.trim()) return;
    const told = loadTold();
    const fresh = mentionsOf(state.byId.values(), me, myName).filter((m) => !told.has(m.id));
    if (!fresh.length) return;
    const now = Date.now();
    const seen = readMarks();
    const tell = notify ? fresh.filter((m) => now - m.at < FRESH_MS && m.at > (seen[m.note.media] ?? 0) && !(document.hasFocus() && m.note.media === current)) : [];
    for (const m of tell.slice(-3)) {
      const hit = findMedia(shots, m.note.media);
      const where = hit ? `${hit.shot.name} ${hit.item.label}, frame ${m.note.frame + 1}` : `Frame ${m.note.frame + 1}`;
      void backend.notify(`${m.name} mentioned you`, `${where}: ${m.text}`.slice(0, 240));
    }
    if (tell.length > 3) void backend.notify("Cerno", `And ${tell.length - 3} more notes that mention you`);
    for (const m of fresh) told.add(m.id);
    saveTold(told);
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  return { unread, mentioned, team };
}
