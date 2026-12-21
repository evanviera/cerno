import { useEffect, useRef, useState } from "react";

// The shot list and the notes panel are as wide as the person drags them
// (double-click an edge for the default). Widths are personal (prefs).

interface Props {
  /** "list": the edge right of the shot list. "notes": the edge left of the notes panel. */
  side: "list" | "notes";
  width: number;
  def: number;
  min: number;
  max: number;
  onWidth: (w: number) => void;
}

/** Room the stage keeps, however wide the panels get. */
export const STAGE_MIN = 420;

export function Resizer({ side, width, def, min, max, onWidth }: Props) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const dir = side === "list" ? 1 : -1;
  const set = (w: number) => onWidth(Math.round(Math.max(min, Math.min(Math.max(min, max), w))));
  const label = side === "list" ? "Shot list width" : "Notes width";
  return (
    <div
      className={`resizer is-${side}`}
      style={side === "list" ? { left: width - 4 } : { right: width - 4 }}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize. Double-click for the default width."
      data-testid={`resize-${side}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width };
        document.body.classList.add("is-resizing");
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (s) set(s.w + (e.clientX - s.x) * dir);
      }}
      onPointerUp={() => {
        start.current = null;
        document.body.classList.remove("is-resizing");
      }}
      onPointerCancel={() => {
        start.current = null;
        document.body.classList.remove("is-resizing");
      }}
      onDoubleClick={() => set(def)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation();
        set(width + (e.key === "ArrowRight" ? 16 : -16) * dir);
      }}
    />
  );
}

export function useWindowWidth(): number {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}
