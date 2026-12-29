import type { ReviewState } from "./state";
import type { ExportRow } from "./exportNotes";
import { shownStatus } from "./state.js";
import { timecodeAt } from "./timecode.js";
import { PdfDoc, pdfText, textWidth, wrap, type PdfImage, type PdfPage } from "./pdf.js";

// The one-click review summary: a cover with every version and its status,
// then each version's notes with the frame (and drawing) beside each one.
// Letter, landscape. Quiet greys; status is a small colored dot, as in the app.

const M = 40;
const IMG_W = 260;
const GAP = 16;
const FOOT = 28;
const STATUS = { none: "No status", review: "In review", changes: "Needs changes", approved: "Approved" } as const;
const STATUS_RGB: Record<keyof typeof STATUS, [number, number, number]> = { none: [0.8, 0.8, 0.8], review: [0.6, 0.6, 0.6], changes: [0.54, 0.33, 0.07], approved: [0.15, 0.44, 0.33] };
const INK = 0.08;
const MUTED = 0.42;
const RULE = 0.88;

const day = (at: number) => new Date(at).toLocaleDateString([], { month: "short", day: "numeric" });

class Cursor {
  page: PdfPage;
  y = M;
  constructor(readonly doc: PdfDoc) {
    this.page = doc.addPage();
  }
  get bottom() {
    return this.doc.height - M - FOOT;
  }
  /** Room for `h` more points, or a new page. */
  need(h: number) {
    if (this.y + h > this.bottom) this.next();
  }
  next() {
    this.page = this.doc.addPage();
    this.y = M;
  }
}

/** First line narrower (after a bold name), the rest full width. */
function wrapAfter(text: string, size: number, first: number, width: number): string[] {
  const [line0, ...rest] = wrap(text, "regular", size, first);
  if (!rest.length) return [line0 ?? ""];
  return [line0, ...wrap(rest.join(" "), "regular", size, width)];
}

export function summaryPdf(title: string, rows: ExportRow[], state: ReviewState, frames: Map<string, PdfImage>): Uint8Array {
  const doc = new PdfDoc();
  const width = doc.width - M * 2;
  const c = new Cursor(doc);
  const notes = rows.flatMap((r) => r.notes);
  const open = notes.filter((n) => !n.resolved).length;

  c.page.text(pdfText(title), M, c.y + 18, 20, "bold", INK);
  c.y += 34;
  c.page.text(
    `${new Date().toLocaleDateString([], { year: "numeric", month: "long", day: "numeric" })} · ${rows.length} ${rows.length === 1 ? "version" : "versions"} · ${notes.length} ${notes.length === 1 ? "note" : "notes"}, ${open} open`,
    M,
    c.y,
    10,
    "regular",
    MUTED
  );
  c.y += 26;

  // The overview: every version, its status and its notes.
  const cols = [M, M + 300, M + 380, M + 540];
  for (const [i, h] of ["Shot", "Version", "Status", "Notes"].entries()) c.page.text(h, cols[i], c.y, 9, "bold", MUTED);
  c.y += 6;
  c.page.rect(M, c.y, width, 0.6, RULE);
  c.y += 14;
  for (const { shot, item, notes: ns } of rows) {
    c.need(16);
    const s = shownStatus(state, item.id);
    c.page.text(pdfText(shot.name), cols[0], c.y, 10, "regular", INK);
    c.page.text(pdfText(item.label), cols[1], c.y, 10, "regular", INK);
    c.page.dot(cols[2] + 3, c.y - 3.5, 3, STATUS_RGB[s]);
    c.page.text(STATUS[s], cols[2] + 12, c.y, 10, "regular", INK);
    const o = ns.filter((n) => !n.resolved).length;
    c.page.text(ns.length ? `${o} open of ${ns.length}` : "None", cols[3], c.y, 10, "regular", ns.length ? INK : MUTED);
    c.y += 16;
  }

  // Each version's notes, one per row: the frame on the left, the words on the right.
  for (const { shot, item, meta, notes: ns } of rows) {
    if (!ns.length) continue;
    // A version starts on the page it fits on (its heading and first note together).
    c.y += 30;
    c.need(32 + 160);
    const s = shownStatus(state, item.id);
    const mark = state.status.get(item.id);
    c.page.text(pdfText(`${shot.name} ${item.label}`), M, c.y + 14, 15, "bold", INK);
    const headW = textWidth(pdfText(`${shot.name} ${item.label}`), "bold", 15);
    c.page.dot(M + headW + 12, c.y + 9, 3.5, STATUS_RGB[s]);
    c.page.text(pdfText(`${STATUS[s]}${mark ? ` by ${mark.name}, ${day(mark.at)}` : ""}`), M + headW + 20, c.y + 13, 10, "regular", MUTED);
    c.y += 32;
    ns.forEach((n, i) => {
      const img = frames.get(n.id);
      let iw = img ? IMG_W : 0;
      let ih = img ? (IMG_W * img.height) / img.width : 0;
      if (ih > 200) {
        iw = (iw * 200) / ih;
        ih = 200;
      }
      const tx = img ? M + IMG_W + GAP : M;
      const tw = width - (tx - M);
      const tc = meta ? timecodeAt(n.frame, meta.fps, meta.timecode) : "";
      const frame = n.frameEnd !== undefined ? `Frames ${n.frame + 1}–${n.frameEnd + 1}` : `Frame ${n.frame + 1}`;
      const where = meta?.kind === "image" ? "" : `${frame}${tc ? ` · ${tc}` : ""} · `;
      const head = pdfText(`${where}${n.name}${n.client ? " (client)" : ""} · ${day(n.at)}${n.resolved ? ` · Resolved by ${n.resolved.name}` : ""}`);
      const body = n.text ? wrap(n.text, "regular", 11, tw) : [];
      const replies = n.replies.map((r) => {
        const who = pdfText(`${r.name}  `);
        const ww = textWidth(who, "bold", 10);
        return { who, ww, lines: wrapAfter(r.text, 10, tw - 12 - ww, tw - 12) };
      });
      const textH = 14 + body.length * 14 + replies.reduce((h, r) => h + 6 + r.lines.length * 13, 0);
      if (i > 0) {
        c.need(Math.min(Math.max(ih, textH), c.bottom - M) + 18);
        if (c.y > M) c.page.rect(M, c.y - 11, width, 0.6, RULE);
      } else c.need(Math.min(Math.max(ih, textH), c.bottom - M));
      const top = c.y;
      const startPage = c.page;
      if (img) c.page.image(doc.image(img), M + (IMG_W - iw) / 2, top, iw, ih);
      let y = top + 9;
      c.page.text(head, tx, y, 9, "regular", MUTED);
      y += 16;
      const line = (draw: (yy: number) => void, h: number) => {
        if (y + h > c.bottom + 10) {
          c.next();
          y = c.y + 10;
        }
        draw(y);
        y += h;
      };
      for (const l of body) line((yy) => c.page.text(l, tx, yy, 11, "regular", INK), 14);
      for (const r of replies) {
        y += 6;
        r.lines.forEach((l, k) =>
          line((yy) => {
            c.page.rect(tx, yy - 10, 1.2, 13, RULE);
            if (k === 0) {
              c.page.text(r.who, tx + 12, yy, 10, "bold", INK);
              c.page.text(l, tx + 12 + r.ww, yy, 10, "regular", 0.24);
            } else c.page.text(l, tx + 12, yy, 10, "regular", 0.24);
          }, 13)
        );
      }
      // Past the picture's foot, unless the words went on to another page.
      c.y = (c.page === startPage ? Math.max(y - 10, top + ih) : y - 10) + 22;
    });
  }

  doc.pages.forEach((p, i) => {
    p.text(pdfText(title), M, doc.height - M + 8, 8, "regular", MUTED);
    const label = `Page ${i + 1} of ${doc.pages.length}`;
    p.text(label, doc.width - M - textWidth(label, "regular", 8), doc.height - M + 8, 8, "regular", MUTED);
  });
  return doc.build(title);
}
