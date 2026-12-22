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

/** A text stroke's size on screen (estimated: the letters' real widths depend on the font). */
function textSize(s: Stroke, h: number): { size: number; width: number } {
  const size = Math.max(12, s.width * h * 6);
  return { size, width: size * 0.56 * (s.text ?? "").length };
}

/** A stroke's bounds in a w×h box, in pixels, without its thickness. */
export function strokeBox(s: Stroke, w: number, h: number): { x: number; y: number; w: number; h: number } {
  if (s.tool === "text") {
    const [x, y] = s.points[0] ?? [0, 0];
    const t = textSize(s, h);
    return { x: x * w, y: y * h - t.size * 0.8, w: t.width, h: t.size * 1.05 };
  }
  const xs = s.points.map((p) => p[0] * w);
  const ys = s.points.map((p) => p[1] * h);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? clamp01(((px - ax) * dx + (py - ay) * dy) / len) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Whether the point (frame units) is on a stroke drawn in a w×h box, give or take `slack` pixels. */
export function hitsStroke(s: Stroke, x: number, y: number, w: number, h: number, slack = 8): boolean {
  if (!s.points.length) return false;
  const px = x * w;
  const py = y * h;
  const near = slack + (s.width * h) / 2;
  const box = strokeBox(s, w, h);
  if (px < box.x - near || px > box.x + box.w + near || py < box.y - near || py > box.y + box.h + near) return false;
  if (s.tool === "text") return true;
  if (s.tool === "ellipse") {
    const rx = Math.max(box.w / 2, 0.5);
    const ry = Math.max(box.h / 2, 0.5);
    const cx = box.x + rx;
    const cy = box.y + ry;
    const around = Array.from({ length: 49 }, (_, i) => [cx + rx * Math.cos((i * Math.PI) / 24), cy + ry * Math.sin((i * Math.PI) / 24)]);
    return around.some(([ax, ay], i) => i > 0 && toSegment(px, py, around[i - 1][0], around[i - 1][1], ax, ay) <= near);
  }
  let pts = s.points.map(([a, b]) => [a * w, b * h]);
  if (s.tool === "rect") {
    const [[x1, y1], [x2, y2]] = [pts[0], pts[pts.length - 1]];
    pts = [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
      [x1, y1]
    ];
  }
  if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]) <= near;
  return pts.some(([ax, ay], i) => i > 0 && toSegment(px, py, pts[i - 1][0], pts[i - 1][1], ax, ay) <= near);
}

/** The stroke on top at a point, or -1. */
export function strokeAt(strokes: Stroke[], x: number, y: number, w: number, h: number, slack?: number): number {
  for (let i = strokes.length - 1; i >= 0; i -= 1) if (hitsStroke(strokes[i], x, y, w, h, slack)) return i;
  return -1;
}

/** Every stroke the pointer passed over going from one point to the next (a fast drag skips a long way between events). */
export function strokesAcross(strokes: Stroke[], from: [number, number], to: [number, number], w: number, h: number): number[] {
  const steps = Math.max(1, Math.ceil(Math.hypot((to[0] - from[0]) * w, (to[1] - from[1]) * h) / 6));
  const out = new Set<number>();
  for (let i = 0; i <= steps; i += 1) {
    const hit = strokeAt(strokes, from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps, w, h);
    if (hit >= 0) out.add(hit);
  }
  return [...out];
}

/** A stroke moved by (dx, dy) frame units, kept whole and inside the frame. */
export function moveStroke(s: Stroke, dx: number, dy: number): Stroke {
  const xs = s.points.map((p) => p[0]);
  const ys = s.points.map((p) => p[1]);
  const mx = Math.max(-Math.min(...xs), Math.min(1 - Math.max(...xs), dx));
  const my = Math.max(-Math.min(...ys), Math.min(1 - Math.max(...ys), dy));
  return { ...s, points: s.points.map(([x, y]) => [round(x + mx), round(y + my)]) };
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
