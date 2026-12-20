import type { MediaItem, MediaMeta, Shot } from "../types";
import type { Note, ReviewState } from "./state";
import { statusOf } from "./state.js";
import { timecodeAt } from "./timecode.js";

// Notes out of Cerno: a CSV for editors, and a printable page (the person
// saves it as a PDF from the print dialog) with each note's frame.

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

export function rowsFor(shots: Shot[], state: ReviewState, metas: Record<string, MediaMeta>, only?: Set<string>): ExportRow[] {
  const rows: ExportRow[] = [];
  for (const shot of shots)
    for (const item of shot.versions) {
      if (!item.id || (only && !only.has(item.id))) continue;
      const notes = state.notes.get(item.id) ?? [];
      if (notes.length || only) rows.push({ shot, item, meta: metas[item.id], notes });
    }
  return rows;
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

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A self-contained HTML page of notes; `frames` maps note id -> PNG data URL of the frame with its drawing. */
export function notesPage(title: string, rows: ExportRow[], state: ReviewState, frames: Map<string, string>): string {
  const body = rows
    .map(({ shot, item, meta, notes }) => {
      const items = notes
        .map((n) => {
          const tc = meta ? timecodeAt(n.frame, meta.fps, meta.timecode) : "";
          const img = frames.get(n.id);
          return `<div class="n">${img ? `<img src="${img}" alt="">` : ""}<div><div class="m">Frame ${n.frame + 1}${n.frameEnd !== undefined ? `–${n.frameEnd + 1}` : ""} · ${esc(tc)} · ${esc(n.name)}${n.resolved ? " · resolved" : ""}</div><p>${esc(n.text)}</p>${n.replies.map((r) => `<p class="r"><b>${esc(r.name)}</b> ${esc(r.text)}</p>`).join("")}</div></div>`;
        })
        .join("");
      return `<section><h2>${esc(shot.name)} <span>${esc(item.label)} · ${esc(statusOf(state, item.id))}</span></h2>${items || "<p class='m'>No notes.</p>"}</section>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:13px -apple-system,"Segoe UI",sans-serif;color:#151515;margin:32px}h1{font-size:22px;font-weight:600}h2{font-size:16px;font-weight:600;margin:28px 0 8px}h2 span{color:#6b6b6b;font-weight:400}
.n{display:flex;gap:16px;padding:12px 0;border-top:1px solid #e6e6e6;break-inside:avoid}.n img{width:320px;border-radius:4px}.m{color:#6b6b6b;font-size:12px}p{margin:4px 0}.r{color:#3c3c3c}
</style></head><body><h1>${esc(title)}</h1><p class="m">${new Date().toLocaleString()}</p>${body}</body></html>`;
}
