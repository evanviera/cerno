import type { MediaItem, MediaMeta, Shot } from "../types";
import type { Note, ReviewState } from "./state";
import { statusOf } from "./state.js";
import { timecodeAt } from "./timecode.js";

// Notes out of Cerno: which versions and notes to export, and a CSV for
// editors. The PDF summary is in summaryPdf.ts.

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export interface ExportRow {
  shot: Shot;
  item: MediaItem;
  meta: MediaMeta | undefined;
  notes: Note[];
}

/** `only`: a review list's versions (ids), in its order. */
export function rowsFor(shots: Shot[], state: ReviewState, metas: Record<string, MediaMeta>, only?: string[]): ExportRow[] {
  const rows: ExportRow[] = [];
  for (const shot of shots)
    for (const item of shot.versions) {
      if (!item.id || (only && !only.includes(item.id))) continue;
      const notes = state.notes.get(item.id) ?? [];
      if (notes.length || only) rows.push({ shot, item, meta: metas[item.id], notes });
    }
  // A review list's own order.
  return only ? rows.sort((a, b) => only.indexOf(a.item.id) - only.indexOf(b.item.id)) : rows;
}

export function notesCsv(rows: ExportRow[], state: ReviewState): string {
  const out = [["Shot", "Version", "Status", "Frame", "Timecode", "Author", "Note", "Replies", "Resolved", "Has drawing"].join(",")];
  for (const { shot, item, meta, notes } of rows)
    for (const n of notes) {
      const tc = meta ? timecodeAt(n.frame, meta.fps, meta.timecode) : "";
      out.push(
        [shot.name, item.label, statusOf(state, item.id), n.frameEnd !== undefined ? `${n.frame + 1}-${n.frameEnd + 1}` : n.frame + 1, tc, n.name, n.text, n.replies.map((r) => `${r.name}: ${r.text}`).join(" | "), n.resolved ? `yes (${n.resolved.name})` : "no", n.drawing.length ? "yes" : "no"]
          .map(csvCell)
          .join(",")
      );
    }
  return out.join("\n") + "\n";
}
