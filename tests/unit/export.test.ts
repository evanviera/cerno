import { describe, expect, it } from "vitest";
import { PdfDoc, pdfText, wrap } from "../../src/lib/pdf.js";
import { notesCsv, type ExportRow } from "../../src/lib/exportNotes.js";
import { reduce } from "../../src/lib/state.js";
import { newSecret, signEvent } from "../../src/lib/events.js";
import { crc32, safeName, zip } from "../../src/lib/zip.js";

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join("");

describe("PDF summary writer", () => {
  it("writes a PDF whose cross-reference table points at every object", () => {
    const doc = new PdfDoc();
    const img = doc.image({ jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 2, height: 1 });
    const p = doc.addPage();
    p.text("Frame 12 · “quoted” — café", 40, 40, 11);
    p.image(img, 40, 60, 100, 50);
    doc.addPage().text("two", 40, 40, 11, "bold");
    const s = latin1(doc.build("Review"));
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe("xref");
    const offsets = s
      .slice(xref)
      .split("\n")
      .slice(3)
      .filter((l) => / n $/.test(l))
      .map((l) => Number(l.slice(0, 10)));
    offsets.forEach((o, i) => expect(s.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    expect(s).toContain("/Count 2");
    expect(s).toContain("/Filter /DCTDecode");
  });

  it("keeps the characters Helvetica can show, and wraps to a width", () => {
    expect(pdfText("ok ✨ café\nnext")).toBe("ok  café next");
    const lines = wrap("the arm pops here, can we ease into the hold over four frames", "regular", 11, 120);
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.join(" ")).toBe("the arm pops here, can we ease into the hold over four frames");
    expect(wrap("x".repeat(80), "regular", 11, 100).length).toBeGreaterThan(1);
  });
});

describe("notes CSV", () => {
  it("gives a range both its timecodes", () => {
    const me = newSecret();
    const state = reduce([signEvent({ kind: "note", media: "a", frame: 24, frameEnd: 47, text: "Trim, please", drawing: [] }, me, "Evan", 1), signEvent({ kind: "note", media: "a", frame: 60, text: "Here", drawing: [] }, me, "Evan", 2)]);
    const item = { id: "a", label: "v01" };
    const rows = [{ shot: { name: "Cut" }, item, meta: { fps: [24, 1], timecode: "01:00:00:00" }, notes: state.notes.get("a") }] as unknown as ExportRow[];
    const [head, first, second] = notesCsv(rows, state).split("\n");
    expect(head).toContain("Timecode,End timecode");
    expect(first).toBe('Cut,v01,,25-48,01:00:01:00,01:00:01:23,Evan,"Trim, please",,no,no');
    expect(second).toContain("61,01:00:02:12,,Evan,Here");
  });
});

describe("frames ZIP", () => {
  it("checksums and lays out a stored ZIP", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const z = zip([
      { name: "sh010 v003 f0013.png", bytes: new Uint8Array([1, 2, 3]) },
      { name: "notes.csv", bytes: new TextEncoder().encode("a,b\n") }
    ]);
    const v = new DataView(z.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const end = z.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    const dir = v.getUint32(end + 16, true);
    expect(v.getUint32(dir, true)).toBe(0x02014b50);
    expect(safeName('a/b:c*"d"  e')).toBe("a-b-c-d- e");
  });
});
