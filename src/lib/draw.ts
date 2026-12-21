import type { Stroke } from "../types";

// Strokes are stored in frame space (0–1), so they land in the same place on
// the proxy, the original, a client's browser and an exported image.

export function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

/** Drop points closer than `min` (frame units) so pen strokes stay small. */
export function simplify(points: [number, number][], min = 0.0015): [number, number][] {
  const out: [number, number][] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= min) out.push([round(p[0]), round(p[1])]);
  }
  if (points.length > 1 && out.length === 1) out.push([round(points[points.length - 1][0]), round(points[points.length - 1][1])]);
  return out;
}

function round(v: number) {
  return Math.round(v * 10000) / 10000;
}

function arrowHead(x1: number, y1: number, x2: number, y2: number, size: number): string {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const l = [x2 - size * Math.cos(a - 0.45), y2 - size * Math.sin(a - 0.45)];
  const r = [x2 - size * Math.cos(a + 0.45), y2 - size * Math.sin(a + 0.45)];
  return `M${l[0]},${l[1]} L${x2},${y2} L${r[0]},${r[1]}`;
}

/** SVG path data for a stroke drawn in a w×h box. Text strokes return "". */
export function strokePath(s: Stroke, w: number, h: number): string {
  const pts = s.points.map(([x, y]) => [x * w, y * h] as const);
  if (!pts.length) return "";
  const [x1, y1] = pts[0];
  const [x2, y2] = pts[pts.length - 1];
  switch (s.tool) {
    case "pen": {
      if (pts.length === 1) return `M${x1},${y1} L${x1 + 0.01},${y1}`;
      let d = `M${x1},${y1}`;
      for (let i = 1; i < pts.length - 1; i += 1) {
        const [cx, cy] = pts[i];
        const [nx, ny] = pts[i + 1];
        d += ` Q${cx},${cy} ${(cx + nx) / 2},${(cy + ny) / 2}`;
      }
      return `${d} L${x2},${y2}`;
    }
    case "line":
      return `M${x1},${y1} L${x2},${y2}`;
    case "arrow":
      return `M${x1},${y1} L${x2},${y2} ${arrowHead(x1, y1, x2, y2, Math.max(10, s.width * h * 5))}`;
    case "rect":
      return `M${x1},${y1} L${x2},${y1} L${x2},${y2} L${x1},${y2} Z`;
    case "ellipse": {
      const rx = Math.abs(x2 - x1) / 2;
      const ry = Math.abs(y2 - y1) / 2;
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      return `M${cx - rx},${cy} A${rx},${ry} 0 1,0 ${cx + rx},${cy} A${rx},${ry} 0 1,0 ${cx - rx},${cy} Z`;
    }
    default:
      return "";
  }
}

/** Draw strokes onto a canvas (exports, Limn cards, Locus frames). */
export function paintStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], w: number, h: number, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of strokes) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = Math.max(1, s.width * h);
    if (s.tool === "text") {
      const [x, y] = s.points[0] ?? [0, 0];
      ctx.font = `600 ${Math.max(12, s.width * h * 6)}px -apple-system, "Segoe UI", sans-serif`;
      ctx.fillText(s.text ?? "", x * w, y * h);
      continue;
    }
    ctx.stroke(new Path2D(strokePath(s, w, h)));
  }
  ctx.restore();
}

/** A frame with its drawing on a canvas, no wider than `maxWidth`. */
export function frameCanvas(bmp: ImageBitmap | HTMLImageElement, strokes: Stroke[], maxWidth = 1920): HTMLCanvasElement {
  const scale = Math.min(1, maxWidth / bmp.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  paintStrokes(ctx, strokes, canvas.width, canvas.height);
  return canvas;
}

export async function canvasBytes(canvas: HTMLCanvasElement, type = "image/png", quality?: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
  return new Uint8Array(await (blob ?? new Blob()).arrayBuffer());
}

/** A frame with its drawing, as a PNG. */
export async function frameImage(bmp: ImageBitmap | HTMLImageElement, strokes: Stroke[], maxWidth = 1920): Promise<Uint8Array> {
  return canvasBytes(frameCanvas(bmp, strokes, maxWidth));
}
