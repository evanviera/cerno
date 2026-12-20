import { useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { Stroke } from "../types";
import type { Rect } from "./FrameView";
import { clamp01, simplify, strokePath } from "../lib/draw.js";

export type Tool = Stroke["tool"] | "pointer" | null;

export interface Layer {
  strokes: Stroke[];
  opacity?: number;
  key: string;
}

export interface Dot {
  key: string;
  x: number;
  y: number;
  label: string;
  color: string;
}

interface Props {
  rect: Rect;
  layers: Layer[];
  tool: Tool;
  color: string;
  width: number;
  /** A finished stroke. */
  onStroke?: (s: Stroke) => void;
  /** Points while drawing (live sessions show them as they're drawn). */
  onDrawing?: (s: Stroke | null) => void;
  /** Laser pointer moves (frame units), null when it leaves. */
  onPointer?: (p: { x: number; y: number } | null) => void;
  dots?: Dot[];
}

function StrokeView({ s, rect }: { s: Stroke; rect: Rect }) {
  if (s.tool === "text") {
    const [x, y] = s.points[0] ?? [0, 0];
    return (
      <text x={x * rect.w} y={y * rect.h} fill={s.color} fontSize={Math.max(12, s.width * rect.h * 6)} fontWeight={600} className="draw-text">
        {s.text}
      </text>
    );
  }
  return <path d={strokePath(s, rect.w, rect.h)} stroke={s.color} strokeWidth={Math.max(1.5, s.width * rect.h)} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
}

export function DrawLayer({ rect, layers, tool, color, width, onStroke, onDrawing, onPointer, dots = [] }: Props) {
  const [live, setLive] = useState<Stroke | null>(null);
  const [typing, setTyping] = useState<{ x: number; y: number; text: string } | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  const at = (e: RPointerEvent): [number, number] => {
    const b = svg.current!.getBoundingClientRect();
    return [clamp01((e.clientX - b.left) / b.width), clamp01((e.clientY - b.top) / b.height)];
  };

  const drawing = tool && tool !== "pointer";

  const down = (e: RPointerEvent) => {
    if (!drawing || e.button !== 0) return;
    const p = at(e);
    if (tool === "text") {
      setTyping({ x: p[0], y: p[1], text: "" });
      return;
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    const s: Stroke = { tool: tool as Stroke["tool"], color, width, points: [p, p] };
    setLive(s);
    onDrawing?.(s);
  };

  const move = (e: RPointerEvent) => {
    if (tool === "pointer") {
      const [x, y] = at(e);
      onPointer?.({ x, y });
      return;
    }
    if (!live) return;
    const p = at(e);
    const next = live.tool === "pen" ? { ...live, points: [...live.points, p] } : { ...live, points: [live.points[0], p] };
    setLive(next);
    onDrawing?.(next);
  };

  const up = () => {
    if (!live) return;
    const pts = live.tool === "pen" ? simplify(live.points) : simplify(live.points, 0);
    const tiny = live.tool !== "pen" && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.004;
    if (!tiny) onStroke?.({ ...live, points: pts });
    setLive(null);
    onDrawing?.(null);
  };

  const finishText = () => {
    if (typing && typing.text.trim()) onStroke?.({ tool: "text", color, width, points: [[typing.x, typing.y]], text: typing.text.trim().slice(0, 200) });
    setTyping(null);
  };

  return (
    <div className={`draw-layer ${drawing ? "is-drawing" : ""} ${tool === "pointer" ? "is-pointing" : ""}`} style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
      <svg
        ref={svg}
        width={rect.w}
        height={rect.h}
        data-testid="draw-layer"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => tool === "pointer" && onPointer?.(null)}
      >
        {layers.map((l) => (
          <g key={l.key} opacity={l.opacity ?? 1}>
            {l.strokes.map((s, i) => (
              <StrokeView key={i} s={s} rect={rect} />
            ))}
          </g>
        ))}
        {live && <StrokeView s={live} rect={rect} />}
      </svg>
      {dots.map((d) => (
        <div key={d.key} className="laser" style={{ left: d.x * rect.w, top: d.y * rect.h, ["--dot" as string]: d.color }}>
          <span>{d.label}</span>
        </div>
      ))}
      {typing && (
        <input
          className="draw-input"
          autoFocus
          style={{ left: typing.x * rect.w, top: typing.y * rect.h - 14, color }}
          value={typing.text}
          placeholder="Text"
          onChange={(e) => setTyping({ ...typing, text: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") finishText();
            if (e.key === "Escape") setTyping(null);
          }}
          onBlur={finishText}
        />
      )}
    </div>
  );
}
