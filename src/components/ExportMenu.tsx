import type { Backend } from "../ipc";
import type { Project } from "./useProject";
import type { Note } from "../lib/state";
import type { OpenList } from "./useLists";
import { notesCsv, rowsFor, type ExportRow } from "../lib/exportNotes.js";
import { canvasBytes, frameCanvas } from "../lib/draw.js";
import { summaryPdf } from "../lib/summaryPdf.js";
import { safeName, zip } from "../lib/zip.js";
import type { PdfImage } from "../lib/pdf";
import { Player } from "../player/player.js";

// Notes out of Cerno: a CSV for editors, a one-click PDF summary with each
// note's frame, and a ZIP of the frames with their drawings for artists.
// Markers for an editing app have their own dialog (MarkersDialog.tsx).

/** Each note's frame with its drawing, made into whatever `make` returns. Loads each version once. */
async function framesFor<T>(
  backend: Backend,
  project: Project,
  rows: ExportRow[],
  maxWidth: number,
  make: (c: HTMLCanvasElement, n: Note, row: ExportRow) => Promise<T>,
  progress: (done: number, all: number) => void
): Promise<{ frames: Map<string, T>; missing: number }> {
  const out = new Map<string, T>();
  const all = rows.reduce((k, r) => k + (r.meta ? r.notes.length : 0), 0);
  let done = 0;
  for (const row of rows) {
    if (!row.meta || !row.notes.length) continue;
    try {
      if (row.meta.kind === "image") {
        const img = new Image();
        img.src = backend.mediaUrl(project.root, row.item.id, "still.jpg");
        await img.decode();
        for (const n of row.notes) {
          out.set(n.id, await make(frameCanvas(img, n.drawing, maxWidth), n, row));
          progress(++done, all);
        }
        continue;
      }
      const review = await backend.mediaSource(project.root, row.item.id, "review.mp4");
      if (!review) continue;
      const player = await Player.load({ review, fps: row.meta.fps }, { maxFrames: 24 });
      try {
        for (const n of [...row.notes].sort((a, b) => a.frame - b.frame)) {
          const bmp = await player.exactFrame(n.frame);
          if (bmp) out.set(n.id, await make(frameCanvas(bmp, n.drawing, maxWidth), n, row));
          progress(++done, all);
        }
      } finally {
        player.destroy();
      }
    } catch {
      // a version we can't decode here goes without pictures, and `missing` says how many
    }
  }
  return { frames: out, missing: rows.reduce((k, r) => k + r.notes.length, 0) - out.size };
}

/** Never quietly: what the file is missing. */
const without = (missing: number) => (missing ? `, without ${missing} ${missing === 1 ? "picture" : "pictures"} that couldn't be read here` : "");

export function ExportMenu({ backend, project, open, close, flash, onMarkers }: { backend: Backend; project: Project; open: OpenList | null; close: () => void; flash: (t: string) => void; onMarkers: () => void }) {
  const go = async (format: "csv" | "pdf" | "frames") => {
    close();
    const only = open?.entries.flatMap((e) => (e.hit?.item.id ? [e.hit.item.id] : []));
    const rows = rowsFor(project.shots, project.state, project.metas, only);
    if (!rows.some((r) => r.notes.length)) {
      flash(open ? `No notes in ${open.list.name} yet.` : "No notes to export yet.");
      return;
    }
    const name = open?.list.name ?? project.file?.name ?? "Cerno";
    const progress = (done: number, all: number) => flash(`Gathering frames ${done} of ${all}…`);
    if (format === "csv") {
      if (await backend.saveAs(`${name} notes.csv`, new TextEncoder().encode(notesCsv(rows, project.state)))) flash("Notes saved");
      return;
    }
    if (format === "pdf") {
      flash("Gathering frames…");
      const { frames, missing } = await framesFor<PdfImage>(backend, project, rows, 720, async (c) => ({ jpeg: await canvasBytes(c, "image/jpeg", 0.86), width: c.width, height: c.height }), progress);
      const pdf = summaryPdf(`${name} review`, rows, project.state, frames);
      if (await backend.saveAs(`${safeName(name)} review.pdf`, pdf)) flash(`Summary saved${without(missing)}`);
      return;
    }
    flash("Gathering frames…");
    const used = new Set<string>();
    const { frames: files, missing } = await framesFor(
      backend,
      project,
      rows,
      4096,
      async (c, n, row) => {
        let base = safeName(`${row.shot.name} ${row.item.label} f${String(n.frame + 1).padStart(4, "0")} ${n.name}`);
        for (let k = 2; used.has(base); k += 1) base = `${base.replace(/ \(\d+\)$/, "")} (${k})`;
        used.add(base);
        return { name: `${base}.png`, bytes: await canvasBytes(c) };
      },
      progress
    );
    if (!files.size) {
      flash("Couldn't read any of these frames here.");
      return;
    }
    const csv = { name: "notes.csv", bytes: new TextEncoder().encode(notesCsv(rows, project.state)) };
    if (await backend.saveAs(`${safeName(name)} frames.zip`, zip([...files.values(), csv]))) flash(`Saved ${files.size} ${files.size === 1 ? "frame" : "frames"}${without(missing)}`);
  };
  return (
    <>
      {open && <div className="menu-note">Notes in {open.list.name} only</div>}
      <button className="menu-item" data-testid="export-pdf" onClick={() => void go("pdf")}>
        Export PDF summary
      </button>
      <button className="menu-item" data-testid="export-frames" onClick={() => void go("frames")}>
        Export frames with drawings
      </button>
      <button className="menu-item" data-testid="export-csv" onClick={() => void go("csv")}>
        Export notes as CSV
      </button>
      <button className="menu-item" data-testid="export-markers" onClick={() => (onMarkers(), close())}>
        Markers for Avid, Premiere or Resolve…
      </button>
    </>
  );
}
