import { useMemo, useState } from "react";
import type { Backend } from "../ipc";
import type { MediaItem, Shot } from "../types";
import type { Prefs } from "../lib/prefs";
import type { OpenList } from "./useLists";
import type { Project } from "./useProject";
import { avidMarkers, cutFor, EDITORS, markersOf, premiereMarkers, resolveMarkers, type MarkerCut } from "../lib/markers.js";
import { findMedia, latest } from "../lib/shots.js";
import { fpsLabel, parseTimecode } from "../lib/timecode.js";
import { safeName, zip } from "../lib/zip.js";
import { Dialog } from "./Dialog.js";

// Notes as markers on an editor's timeline: which app, which cuts, where the
// timeline starts, and how to bring the file in there.

const STEPS: Record<Prefs["editor"], string[]> = {
  avid: ["Load the sequence, and open Tools > Markers.", "Right-click in the Markers window, choose Import Markers, and pick the file."],
  premiere: [
    "File > Import, and pick the file. It opens as a sequence with this cut and its markers. If it can't find the cut, leaving it offline is fine.",
    "To move them to your own sequence, turn on Markers > Copy Paste Includes Sequence Markers.",
    "Copy the clip in the imported sequence, paste it at the start of yours on an empty track, then delete it. The markers stay."
  ],
  resolve: ["In the Media Pool, right-click your timeline.", "Choose Timelines > Import > Timeline Markers from EDL, and pick the file."]
};

interface Props {
  backend: Backend;
  project: Project;
  shot: Shot;
  item: MediaItem;
  open: OpenList | null;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  onClose: () => void;
  flash: (t: string) => void;
}

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function MarkersDialog({ backend, project, shot, item, open, prefs, setPrefs, onClose, flash }: Props) {
  const { shots, state, metas, root } = project;
  const [which, setWhich] = useState<"this" | "all">("this");
  const [resolved, setResolved] = useState(false);
  /** Typed by hand; until then, the file's own. */
  const [typed, setTyped] = useState<string | null>(null);
  const editor = EDITORS.find((e) => e.id === prefs.editor) ?? EDITORS[0];

  const cuts = useMemo(() => {
    const from: { shot: Shot; item: MediaItem }[] =
      which === "this" ? [{ shot, item }] : open ? open.items.flatMap((v) => findMedia(shots, v.id) ?? []) : shots.flatMap((s) => ({ shot: s, item: latest(s) }));
    return from.flatMap((x) => cutFor(x.shot, x.item, state, metas, { resolved, carry: prefs.carryNotes }) ?? []).filter((c) => c.notes.length);
  }, [which, shot, item, open, shots, state, metas, resolved, prefs.carryNotes]);
  const notes = cuts.reduce((k, c) => k + c.notes.length, 0);

  const own = metas[item.id];
  const start = typed ?? (which === "this" ? own?.timecode : undefined) ?? "01:00:00:00";
  const badStart = parseTimecode(start || "01:00:00:00", own?.fps ?? [24, 1]) === null;
  /** Several files: each keeps its own timecode, and what's typed is for those that have none. */
  const startOf = (c: MarkerCut) => (which === "this" ? start || c.meta.timecode : c.meta.timecode ?? start) || "01:00:00:00";
  const askStart = editor.id !== "premiere" && (which === "this" || cuts.some((c) => !c.meta.timecode));

  const save = async () => {
    const files = cuts.map((c) => {
      const title = `${c.shot.name} ${c.item.label}`;
      // An image sequence has no one file to put on a timeline, so Premiere gets the review copy.
      const path = `${root}/${c.item.paths.length > 1 ? `cerno-data/media/${c.item.id}/review.mp4` : c.item.paths[0]}`;
      const text = editor.id === "avid" ? avidMarkers(c, startOf(c)) : editor.id === "resolve" ? resolveMarkers(c, title, startOf(c)) : premiereMarkers(c, `${title} notes`, c.meta.timecode ?? "00:00:00:00", path);
      return { name: `${safeName(title)} markers.${editor.ext}`, bytes: new TextEncoder().encode(text) };
    });
    const used = new Set<string>();
    for (const f of files) {
      const [, base, ext] = /^(.*)(\.\w+)$/.exec(f.name)!;
      for (let k = 2; used.has(f.name.toLowerCase()); k += 1) f.name = `${base} (${k})${ext}`;
      used.add(f.name.toLowerCase());
    }
    const name = open?.list.name ?? project.file?.name ?? "Cerno";
    const ok = files.length === 1 ? await backend.saveAs(files[0].name, files[0].bytes) : await backend.saveAs(`${safeName(name)} ${editor.name} markers.zip`, zip(files));
    if (!ok) return;
    flash(`Saved ${count(cuts.reduce((k, c) => k + markersOf(c).length, 0), "marker")} for ${editor.name}`);
  };

  return (
    <Dialog title="Notes as markers" onClose={onClose} testId="markers-dialog">
      <div className="share-form">
        <label className="field-label">Editing app</label>
        <div className="seg is-wide">
          {EDITORS.map((e) => (
            <button key={e.id} data-testid={`editor-${e.id}`} aria-pressed={e.id === editor.id} className={e.id === editor.id ? "is-on" : ""} onClick={() => setPrefs({ editor: e.id })}>
              {e.name}
            </button>
          ))}
        </div>
        <label className="field-label">Notes on</label>
        <div className="seg is-wide">
          <button className={which === "this" ? "is-on" : ""} title={item.name} onClick={() => setWhich("this")}>
            {shot.name} {item.label}
          </button>
          <button className={which === "all" ? "is-on" : ""} data-testid="markers-all" title={open?.list.name} onClick={() => setWhich("all")}>
            {open ? open.list.name : "Every file's latest version"}
          </button>
        </div>
        {askStart && (
          <>
            <label className="field-label" htmlFor="markers-start">
              {which === "this" ? "Your timeline starts at" : "Files with no timecode start at"}
            </label>
            <input id="markers-start" className="field" data-testid="markers-start" value={start} spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
            {badStart ? (
              <p className="error">Write it like 01:00:00:00, or 01:00:00;00 for drop-frame.</p>
            ) : (
              which === "this" && own && <p className="muted small">{typed !== null ? "" : own.timecode ? "That's what the file says. " : "The file doesn't say. "}Check it against your timeline, which should also run at {fpsLabel(own.fps)} frames a second.</p>
            )}
          </>
        )}
        <label className="check">
          <input type="checkbox" data-testid="markers-resolved" checked={resolved} onChange={(e) => setResolved(e.target.checked)} /> Resolved notes too
        </label>
        <div className="marker-steps">
          <div className="field-label">In {editor.name}</div>
          <ol>
            {STEPS[editor.id].map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
        <div className="dialog-actions">
          <span className="muted small dialog-actions-note" data-testid="markers-count">
            {notes ? `${count(notes, resolved ? "note" : "open note")}${cuts.length > 1 ? ` on ${cuts.length} files, saved as a ZIP` : ""}` : `No ${resolved ? "" : "open "}notes here`}
          </span>
          <button className="btn is-primary" data-testid="save-markers" disabled={!notes || (askStart && badStart)} onClick={() => void save()}>
            Save markers…
          </button>
        </div>
      </div>
    </Dialog>
  );
}
