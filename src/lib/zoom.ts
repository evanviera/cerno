// Zooming into the frame: a scale and an offset (in CSS pixels) applied to
// the fitted picture. Pure math, shared by every view of a compare so they
// stay in register.

export interface Zoom {
  /** 1 is fitted to the window. */
  s: number;
  /** Offset of the picture's center from the fitted center, CSS pixels. */
  x: number;
  y: number;
}

export const FIT: Zoom = { s: 1, x: 0, y: 0 };
export const MAX_ZOOM = 32;
const STEPS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];

export const isFit = (z: Zoom) => z.s === 1 && z.x === 0 && z.y === 0;

/** Keep the picture covering the middle of the view: never pan it off-screen. */
export function clampPan(z: Zoom, w: number, h: number): Zoom {
  if (z.s <= 1) return FIT;
  const mx = (w * (z.s - 1)) / 2;
  const my = (h * (z.s - 1)) / 2;
  return { s: z.s, x: Math.max(-mx, Math.min(mx, z.x)), y: Math.max(-my, Math.min(my, z.y)) };
}

/**
 * Zoom to `s`, keeping the point under (px, py) still. (px, py) is relative
 * to the fitted picture's center; w, h the fitted picture's size.
 */
export function zoomAt(z: Zoom, s: number, px: number, py: number, w: number, h: number): Zoom {
  const next = Math.max(1, Math.min(MAX_ZOOM, s));
  const k = next / z.s;
  return clampPan({ s: next, x: px - (px - z.x) * k, y: py - (py - z.y) * k }, w, h);
}

/** The next zoom step in or out. */
export function step(s: number, dir: 1 | -1): number {
  if (dir > 0) return STEPS.find((v) => v > s + 1e-6) ?? MAX_ZOOM;
  return [...STEPS].reverse().find((v) => v < s - 1e-6) ?? 1;
}

/** "250%": how big a review-copy pixel is on screen, as a percentage. */
export function percent(z: Zoom, fittedW: number, mediaW: number): string {
  return `${Math.round(((fittedW * z.s) / Math.max(1, mediaW)) * 100)}%`;
}
