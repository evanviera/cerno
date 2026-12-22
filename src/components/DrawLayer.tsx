import { useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { Stroke } from "../types";
import type { Rect } from "./FrameView";
import { clamp01, moveStroke, simplify, strokeAt, strokeBox, strokePath, strokesAcross } from "../lib/draw.js";

export type Tool = Stroke["tool"] | "pointer" | "eraser" | "move" | null;

/** True for a tool that puts new strokes on the frame. */
export const isPen = (t: Tool): t is Stroke["tool"] => !!t && t !== "pointer" && t !== "eraser" && t !== "move";

export interface Layer {
  strokes: Stroke[];
  opacity?: number;
  /** A note's id, for saved drawings. */
  key: string;
  /** A saved note's drawing (the eraser and move tools can pick it up). */
  saved?: boolean;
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
  /** Saved drawings, ghosts and other people's live strokes. */
  layers: Layer[];
  /** The drawing in progress: what the eraser and move tools work on. */
  own?: Stroke[];
  selected?: number | null;
  tool: Tool;
  color: string;
  width: number;
  /** The eraser or move tool changed the drawing in progress. */
  onChange?: (strokes: Stroke[], selected?: number | null) => void;
  onSelect?: (i: number | null) => void;
  /** The eraser or move tool landed on a saved drawing: start changing it. False if it isn't yours. */
  onEditSaved?: (key: string) => boolean;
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

const NONE: Stroke[] = [];

export function DrawLayer({ rect, layers, own = NONE, selected = null, tool, color, width, onStroke, onChange, onSelect, onEditSaved, onDrawing, onPointer, dots = [] }: Props) {
  const [live, setLive] = useState<Stroke | null>(null);
  /** Strokes the eraser has passed over, gone when the button comes up (one undo step). */
  const [rubbed, setRubbed] = useState<Set<number> | null>(null);
  const [moving, setMoving] = useState<{ i: number; from: [number, number]; by: [number, number] } | null>(null);
  const [over, setOver] = useState(-1);
  const [typing, setTyping] = useState<{ x: number; y: number; text: string } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  /** Where the eraser was at the last event. */
  const wiped = useRef<[number, number]>([0, 0]);
  /** This drag already met a drawing it can't change: say so once. */
  const refused = useRef(false);

  const at = (e: RPointerEvent): [number, number] => {
    const b = svg.current!.getBoundingClientRect();
    return [clamp01((e.clientX - b.left) / b.width), clamp01((e.clientY - b.top) / b.height)];
  };

  const drawing = tool && tool !== "pointer";
  const picking = tool === "eraser" || tool === "move";
  const hit = (list: Stroke[], p: [number, number]) => strokeAt(list, p[0], p[1], rect.w, rect.h);

  /** The strokes between two pointer positions: in the drawing in progress, or in a saved one of yours (which it then becomes). */
  const pick = (from: [number, number], to: [number, number]): number[] => {
    const mine = strokesAcross(own, from, to, rect.w, rect.h);
    if (mine.length || refused.current) return mine;
    for (const l of [...layers].reverse()) {
      const theirs = l.saved ? strokesAcross(l.strokes, from, to, rect.w, rect.h) : [];
      if (!theirs.length) continue;
      if (onEditSaved?.(l.key)) return theirs;
      refused.current = true;
      break;
    }
    return [];
  };

  const down = (e: RPointerEvent) => {
    if (!drawing || e.button !== 0) return;
    const p = at(e);
    if (picking) {
      (e.target as Element).setPointerCapture(e.pointerId);
      refused.current = false;
      const under = pick(p, p);
      if (tool === "eraser") {
        wiped.current = p;
        setRubbed(new Set(under));
      } else {
        const i = under.length ? under[under.length - 1] : -1;
        onSelect?.(i >= 0 ? i : null);
        if (i >= 0) setMoving({ i, from: p, by: [0, 0] });
      }
      return;
    }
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
    if (picking) {
      const p = at(e);
      if (rubbed) {
        const over = pick(wiped.current, p);
        wiped.current = p;
        if (over.some((i) => !rubbed.has(i))) setRubbed(new Set([...rubbed, ...over]));
      } else if (moving) setMoving({ ...moving, by: [p[0] - moving.from[0], p[1] - moving.from[1]] });
      else setOver(hit(own, p));
      return;
    }
    if (!live) return;
    const p = at(e);
    const next = live.tool === "pen" ? { ...live, points: [...live.points, p] } : { ...live, points: [live.points[0], p] };
    setLive(next);
    onDrawing?.(next);
  };

  const up = () => {
    if (rubbed) {
      if (rubbed.size) onChange?.(own.filter((_, i) => !rubbed.has(i)));
      setRubbed(null);
      setOver(-1);
      return;
    }
    if (moving) {
      const s = own[moving.i];
      // A click without a drag only picks the stroke.
      if (s && Math.hypot(moving.by[0] * rect.w, moving.by[1] * rect.h) > 2)
        onChange?.(
          own.map((x, i) => (i === moving.i ? moveStroke(x, moving.by[0], moving.by[1]) : x)),
          moving.i
        );
      setMoving(null);
      return;
    }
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

  const shownOwn = moving ? own.map((s, i) => (i === moving.i ? moveStroke(s, moving.by[0], moving.by[1]) : s)) : own;
  const box = tool === "move" && selected !== null && shownOwn[selected] ? strokeBox(shownOwn[selected], rect.w, rect.h) : null;
  const pad = box ? 6 + (shownOwn[selected!].width * rect.h) / 2 : 0;

  return (
    <div className={`draw-layer ${tool === "eraser" ? "is-erasing" : ""} ${tool === "move" ? "is-moving" : ""} ${over >= 0 || moving ? "is-over" : ""} ${drawing ? "is-drawing" : ""} ${tool === "pointer" ? "is-pointing" : ""}`} style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
      <svg
        ref={svg}
        width={rect.w}
        height={rect.h}
        data-testid="draw-layer"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => (tool === "pointer" ? onPointer?.(null) : setOver(-1))}
      >
        {layers.map((l) => (
          <g key={l.key} opacity={l.opacity ?? 1}>
            {l.strokes.map((s, i) => (
              <StrokeView key={i} s={s} rect={rect} />
            ))}
          </g>
        ))}
        <g data-testid="own-strokes">
          {shownOwn.map((s, i) => (
            <g key={i} opacity={rubbed?.has(i) || (tool === "eraser" && over === i) ? 0.3 : 1}>
              <StrokeView s={s} rect={rect} />
            </g>
          ))}
        </g>
        {box && <rect className="stroke-box" x={box.x - pad} y={box.y - pad} width={box.w + pad * 2} height={box.h + pad * 2} rx={4} />}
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
