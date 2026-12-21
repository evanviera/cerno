import type { Rect } from "./FrameView";
import type { Prefs } from "../lib/prefs";

// Guides over the frame: a matte for a delivery shape (bars outside it),
// rule of thirds and safe areas inside what the matte leaves, and a center
// cross. Personal (prefs); never part of the review.

export const MATTES: { ratio: number; label: string }[] = [
  { ratio: 2.39, label: "2.39:1 Scope" },
  { ratio: 2, label: "2:1" },
  { ratio: 1.85, label: "1.85:1 Flat" },
  { ratio: 16 / 9, label: "16:9" },
  { ratio: 4 / 3, label: "4:3" },
  { ratio: 1, label: "1:1 Square" },
  { ratio: 4 / 5, label: "4:5 Portrait" },
  { ratio: 9 / 16, label: "9:16 Vertical" }
];

/** The area a matte leaves visible, in rect pixels (relative to the rect). */
export function matteArea(w: number, h: number, ratio: number | null): { x: number; y: number; w: number; h: number } {
  if (!ratio || w <= 0 || h <= 0) return { x: 0, y: 0, w, h };
  if (ratio > w / h) {
    const vh = w / ratio;
    return { x: 0, y: (h - vh) / 2, w, h: vh };
  }
  const vw = h * ratio;
  return { x: (w - vw) / 2, y: 0, w: vw, h };
}

type GuidePrefs = Pick<Prefs, "matte" | "matteOpacity" | "guideThirds" | "guideSafe" | "guideCenter">;

export const anyGuide = (p: GuidePrefs) => !!p.matte || p.guideThirds || p.guideSafe || p.guideCenter;

export function Guides({ rect, prefs }: { rect: Rect; prefs: GuidePrefs }) {
  if (!anyGuide(prefs)) return null;
  const { w, h } = rect;
  const a = matteArea(w, h, prefs.matte);
  const line = { stroke: "rgba(255,255,255,0.55)", strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const, fill: "none" };
  const safe = (k: number) => ({ x: a.x + (a.w * (1 - k)) / 2, y: a.y + (a.h * (1 - k)) / 2, width: a.w * k, height: a.h * k });
  return (
    <svg className="guides" data-testid="guides-overlay" style={{ left: rect.x, top: rect.y, width: w, height: h }} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      {prefs.matte && (
        <g fill={`rgba(0,0,0,${prefs.matteOpacity})`}>
          {a.y > 0.5 && (
            <>
              <rect x={0} y={0} width={w} height={a.y} />
              <rect x={0} y={a.y + a.h} width={w} height={h - a.y - a.h} />
            </>
          )}
          {a.x > 0.5 && (
            <>
              <rect x={0} y={0} width={a.x} height={h} />
              <rect x={a.x + a.w} y={0} width={w - a.x - a.w} height={h} />
            </>
          )}
          <rect x={a.x} y={a.y} width={a.w} height={a.h} {...line} stroke="rgba(255,255,255,0.35)" />
        </g>
      )}
      {prefs.guideThirds && (
        <g {...line}>
          {[1, 2].map((k) => (
            <line key={`v${k}`} x1={a.x + (a.w * k) / 3} y1={a.y} x2={a.x + (a.w * k) / 3} y2={a.y + a.h} />
          ))}
          {[1, 2].map((k) => (
            <line key={`h${k}`} x1={a.x} y1={a.y + (a.h * k) / 3} x2={a.x + a.w} y2={a.y + (a.h * k) / 3} />
          ))}
        </g>
      )}
      {prefs.guideSafe && (
        <g {...line}>
          <rect {...safe(0.93)} strokeDasharray="6 4" />
          <rect {...safe(0.9)} />
        </g>
      )}
      {prefs.guideCenter && (
        <g {...line}>
          <line x1={a.x + a.w / 2 - 12} y1={a.y + a.h / 2} x2={a.x + a.w / 2 + 12} y2={a.y + a.h / 2} />
          <line x1={a.x + a.w / 2} y1={a.y + a.h / 2 - 12} x2={a.x + a.w / 2} y2={a.y + a.h / 2 + 12} />
        </g>
      )}
    </svg>
  );
}
