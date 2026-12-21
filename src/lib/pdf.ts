// A small PDF writer: pages of text (Helvetica, WinAnsi) and JPEG pictures.
// Enough for the review summary; text stays real text, so it can be searched
// and copied. Characters Helvetica can't show (emoji, most non-Latin
// scripts) are left out.

type Font = "regular" | "bold";

// Advance widths per 1000 units for codes 32–126 (Adobe's Helvetica metrics).
// prettier-ignore
const W_REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

// WinAnsi's 0x80–0x9F: the characters, and their widths.
const SPECIAL: Record<string, [number, number]> = {
  "€": [0x80, 556],
  "‚": [0x82, 222],
  "„": [0x84, 333],
  "…": [0x85, 1000],
  "†": [0x86, 556],
  "‡": [0x87, 556],
  "‰": [0x89, 1000],
  Š: [0x8a, 667],
  "‹": [0x8b, 333],
  Œ: [0x8c, 1000],
  Ž: [0x8e, 611],
  "‘": [0x91, 222],
  "’": [0x92, 222],
  "“": [0x93, 333],
  "”": [0x94, 333],
  "•": [0x95, 350],
  "–": [0x96, 556],
  "—": [0x97, 1000],
  "™": [0x99, 1000],
  š: [0x9a, 500],
  "›": [0x9b, 333],
  œ: [0x9c, 944],
  ž: [0x9e, 500],
  Ÿ: [0x9f, 667]
};

function code(ch: string): number | null {
  const c = ch.codePointAt(0)!;
  if (c >= 32 && c <= 126) return c;
  if (c >= 0xa0 && c <= 0xff) return c;
  return SPECIAL[ch]?.[0] ?? null;
}

function charWidth(ch: string, font: Font): number {
  const c = ch.codePointAt(0)!;
  const table = font === "bold" ? W_BOLD : W_REGULAR;
  if (c >= 32 && c <= 126) return table[c - 32];
  if (SPECIAL[ch]) return SPECIAL[ch][1];
  const base = ch.normalize("NFD")[0];
  if (base !== ch && base.codePointAt(0)! >= 32 && base.codePointAt(0)! <= 126) return table[base.codePointAt(0)! - 32];
  return 556;
}

/** Text with the characters a PDF's standard fonts can show (tabs and newlines become spaces). */
export function pdfText(s: string): string {
  let out = "";
  for (const ch of s.replace(/[\t\r\n]+/g, " ")) if (code(ch) !== null) out += ch;
  return out;
}

export function textWidth(s: string, font: Font, size: number): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch, font);
  return (w * size) / 1000;
}

/** Lines no wider than `width`; breaks at spaces, and inside words that are too long. */
export function wrap(text: string, font: Font, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\n/)) {
    let line = "";
    for (const word of pdfText(para).split(/ +/)) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, font, size) <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      let rest = word;
      while (textWidth(rest, font, size) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), font, size) > width) cut -= 1;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

function hexString(s: string): string {
  let hex = "";
  for (const ch of s) {
    const c = code(ch);
    if (c !== null) hex += c.toString(16).padStart(2, "0");
  }
  return `<${hex}>`;
}

const num = (n: number) => (Math.round(n * 100) / 100).toString();

export interface PdfImage {
  /** JPEG bytes (baseline, RGB). */
  jpeg: Uint8Array;
  width: number;
  height: number;
}

export class PdfPage {
  readonly ops: string[] = [];
  readonly images = new Set<number>();
  constructor(
    readonly width: number,
    readonly height: number
  ) {}

  /** Text with its baseline at (x, y), measured from the top-left. Grey is 0 (black) to 1 (white). */
  text(s: string, x: number, y: number, size: number, font: Font = "regular", grey = 0.08) {
    this.ops.push(`BT /${font === "bold" ? "F2" : "F1"} ${num(size)} Tf ${num(grey)} g ${num(x)} ${num(this.height - y)} Td ${hexString(s)} Tj ET`);
  }

  /** A filled rectangle, top-left at (x, y). */
  rect(x: number, y: number, w: number, h: number, grey: number) {
    this.ops.push(`${num(grey)} g ${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re f`);
  }

  /** A filled circle (status dots), centered at (x, y), in RGB 0–1. */
  dot(x: number, y: number, r: number, rgb: [number, number, number]) {
    const k = 0.5523 * r;
    const cy = this.height - y;
    this.ops.push(
      `${rgb.map(num).join(" ")} rg ${num(x + r)} ${num(cy)} m ${num(x + r)} ${num(cy + k)} ${num(x + k)} ${num(cy + r)} ${num(x)} ${num(cy + r)} c ${num(x - k)} ${num(cy + r)} ${num(x - r)} ${num(cy + k)} ${num(x - r)} ${num(cy)} c ${num(x - r)} ${num(cy - k)} ${num(x - k)} ${num(cy - r)} ${num(x)} ${num(cy - r)} c ${num(x + k)} ${num(cy - r)} ${num(x + r)} ${num(cy - k)} ${num(x + r)} ${num(cy)} c f`
    );
  }

  /** A picture (from PdfDoc.image), top-left at (x, y). */
  image(index: number, x: number, y: number, w: number, h: number) {
    this.images.add(index);
    this.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.height - y - h)} cm /Im${index} Do Q`);
  }
}

export class PdfDoc {
  readonly pages: PdfPage[] = [];
  private readonly pictures: PdfImage[] = [];

  constructor(
    readonly width = 792,
    readonly height = 612
  ) {}

  addPage(): PdfPage {
    const p = new PdfPage(this.width, this.height);
    this.pages.push(p);
    return p;
  }

  image(img: PdfImage): number {
    this.pictures.push(img);
    return this.pictures.length - 1;
  }

  build(title: string): Uint8Array {
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [];
    let size = 0;
    const put = (b: Uint8Array | string) => {
      const bytes = typeof b === "string" ? new TextEncoder().encode(b) : b;
      chunks.push(bytes);
      size += bytes.length;
    };
    const obj = (n: number, body: string | Uint8Array[]) => {
      offsets[n] = size;
      put(`${n} 0 obj\n`);
      if (typeof body === "string") put(body);
      else for (const b of body) put(b);
      put("\nendobj\n");
    };
    const imgBase = 5;
    const pageBase = imgBase + this.pictures.length;
    const count = pageBase + this.pages.length * 2;
    put("%PDF-1.4\n%\xC7\xEC\x8F\xA2\n");
    obj(1, `<< /Type /Catalog /Pages 2 0 R >>`);
    obj(2, `<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map((_, i) => `${pageBase + i * 2} 0 R`).join(" ")}] >>`);
    obj(3, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
    obj(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`);
    this.pictures.forEach((p, i) => {
      const head = new TextEncoder().encode(
        `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`
      );
      obj(imgBase + i, [head, p.jpeg, new TextEncoder().encode("\nendstream")]);
    });
    this.pages.forEach((page, i) => {
      const n = pageBase + i * 2;
      const xobjects = [...page.images].map((k) => `/Im${k} ${imgBase + k} 0 R`).join(" ");
      obj(
        n,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjects ? ` /XObject << ${xobjects} >>` : ""} >> /Contents ${n + 1} 0 R >>`
      );
      const content = new TextEncoder().encode(page.ops.join("\n"));
      obj(n + 1, [new TextEncoder().encode(`<< /Length ${content.length} >>\nstream\n`), content, new TextEncoder().encode("\nendstream")]);
    });
    const info = count;
    obj(info, `<< /Title ${hexString(pdfText(title))} /Producer (Cerno) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z) >>`);
    const xref = size;
    put(`xref\n0 ${info + 1}\n0000000000 65535 f \n`);
    for (let n = 1; n <= info; n += 1) put(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
    put(`trailer\n<< /Size ${info + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}
