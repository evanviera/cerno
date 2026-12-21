import type { Backend } from "../ipc";
import type { Project } from "./useProject";
import type { ReviewList } from "../lib/state";
import { notesCsv, notesPage, rowsFor } from "../lib/exportNotes.js";
import { frameImage } from "../lib/draw.js";
import { Player } from "../player/player.js";
import { b64 } from "../lib/seal.js";

/** Frames with their drawings, for the printable page. Loads each version once. */
async function framesFor(backend: Backend, project: Project, rows: ReturnType<typeof rowsFor>): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const row of rows) {
    if (!row.meta || !row.notes.length) continue;
    try {
      if (row.meta.kind === "image") {
        const img = new Image();
        img.src = backend.mediaUrl(project.root, row.item.id, "still.jpg");
        await img.decode();
        for (const n of row.notes) out.set(n.id, `data:image/png;base64,${b64(await frameImage(img, n.drawing, 640))}`);
        continue;
      }
      const review = await backend.mediaSource(project.root, row.item.id, "review.mp4");
      if (!review) continue;
      const player = await Player.load({ review, fps: row.meta.fps }, { maxFrames: 24 });
      for (const n of row.notes) {
        const bmp = await player.exactFrame(n.frame);
        if (bmp) out.set(n.id, `data:image/png;base64,${b64(await frameImage(bmp, n.drawing, 640))}`);
      }
      player.destroy();
    } catch {
      // a version we can't decode here just goes without pictures
    }
  }
  return out;
}

export function ExportMenu({ backend, project, list, close, flash }: { backend: Backend; project: Project; list: ReviewList | null; close: () => void; flash: (t: string) => void }) {
  const go = async (format: "csv" | "page") => {
    close();
    const only = list ? new Set(list.items) : undefined;
    const rows = rowsFor(project.shots, project.state, project.metas, only);
    if (!rows.length) {
      flash("No notes to export yet.");
      return;
    }
    const base = `${list?.name ?? project.file?.name ?? "Cerno"} notes`;
    if (format === "csv") {
      if (await backend.saveAs(`${base}.csv`, new TextEncoder().encode(notesCsv(rows, project.state)))) flash("Notes saved");
      return;
    }
    flash("Gathering frames…");
    const html = notesPage(base, rows, project.state, await framesFor(backend, project, rows));
    if (await backend.saveAs(`${base}.html`, new TextEncoder().encode(html))) flash("Saved. Open it and print to PDF.");
  };
  return (
    <>
      <button className="menu-item" onClick={() => void go("csv")}>
        Export notes as CSV{list ? ` (${list.name})` : ""}
      </button>
      <button className="menu-item" onClick={() => void go("page")}>
        Export notes with frames…
      </button>
    </>
  );
}
