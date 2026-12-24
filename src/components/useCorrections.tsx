import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { MediaItem, Shot } from "../types";
import type { EventBody } from "../lib/events";
import type { Project } from "./useProject";
import { combine, keepApart, putBack, separate } from "../lib/corrections.js";
import { findMedia, latest } from "../lib/shots.js";
import { VersionsDialog } from "./VersionsDialog.js";

/** Correcting what counts as a version: the answers in the shot list, and the dialog. */
export function useCorrections({ project, poster, flash }: { project: Project; poster: (item: MediaItem) => string | null; flash: (t: string) => void }) {
  const { shots, maybe, add } = project;
  /** The shot being corrected: its key, and a file in it in case the key changes. */
  const [fixing, setFixing] = useState<{ key: string; media: string } | null>(null);
  /** The last thing stacked or taken out in the list, and how to undo it. */
  const [done, setDone] = useState<{ text: string; undo: EventBody[] } | null>(null);
  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(null), 8000);
    return () => window.clearTimeout(t);
  }, [done]);
  const flashRef = useRef(flash);
  flashRef.current = flash;

  const fix = useCallback(
    async (bodies: EventBody[], done: string) => {
      for (const b of bodies) await add(b);
      flashRef.current(done);
    },
    [add]
  );
  // Stable, so the shot list doesn't re-render with every frame.
  const inList = useCallback(
    async (bodies: EventBody[], text: string, before: Shot[]) => {
      for (const b of bodies) await add(b);
      setDone({ text, undo: putBack(before) });
    },
    [add]
  );
  const same = useCallback((a: Shot, b: Shot) => void inList(combine(a, b), `${b.name} is now stacked in ${a.name}`, [a, b]), [inList]);
  const takeOut = useCallback((s: Shot, v: MediaItem) => void inList(separate(s, v), `${v.label} is on its own now`, [s]), [inList]);
  const different = useCallback((b: Shot) => void fix(keepApart(b), "Kept apart"), [fix]);
  const edit = useCallback((s: Shot) => setFixing({ key: s.key, media: latest(s).id }), []);

  const shot = fixing ? (shots.find((s) => s.key === fixing.key) ?? (fixing.media ? findMedia(shots, fixing.media)?.shot : undefined)) : undefined;
  const undo = () => {
    if (done) void fix(done.undo, "Undone");
    setDone(null);
  };
  const dialog: ReactNode = (
    <>
      {done && (
        <div className="toast has-action" data-testid="stack-undo">
          {done.text}{" "}
          <button className="link" onClick={undo}>
            Undo
          </button>
        </div>
      )}
      {shot && <VersionsDialog shot={shot} shots={shots} maybe={maybe} poster={poster} onFix={(b, done) => void fix(b, done)} onClose={() => setFixing(null)} />}
    </>
  );
  return { same, different, takeOut, edit, dialog };
}
