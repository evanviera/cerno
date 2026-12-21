import { useEffect, useRef, useState } from "react";
import type { MediaMeta, Stroke } from "../types";
import { useBuffered, type LoadedMedia } from "../player/useMedia.js";
import type { PlayerState } from "../player/player";
import type { Note } from "../lib/state";
import { drawingsAt } from "../lib/state.js";
import { DrawLayer, type Dot, type Layer, type Tool } from "./DrawLayer.js";
import { FrameView, type Rect } from "./FrameView.js";
import { Timeline, type Tick } from "./Timeline.js";
import { Guides } from "./Guides.js";
import { JumpBox } from "./JumpBox.js";
import type { Prefs } from "../lib/prefs";
import { clampPan, FIT, isFit, percent, zoomAt, type Zoom } from "../lib/zoom.js";

// The frame, its drawings and the timeline. Compare mode swaps the single
// frame for two versions (wipe, side by side, onion skin, difference).

export type CompareMode = "wipe" | "side" | "onion" | "diff";

export interface CompareState {
  mode: CompareMode;
  media: LoadedMedia;
  label: string;
  mainLabel: string;
  /** Frame offset of the other version. */
  offset: number;
  split: number;
  opacity: number;
}

interface Props {
  media: LoadedMedia;
  meta: MediaMeta;
  state: PlayerState | null;
  notes: Note[];
  activeNote: string | null;
  pending: Stroke[];
  tool: Tool;
  color: string;
  width: number;
  hold: number;
  ghost: boolean;
  strip: string | null;
  compare: CompareState | null;
  live?: { layers: Layer[]; dots: Dot[]; others: { key: string; frame: number; color: string }[] };
  onStroke: (s: Stroke) => void;
  onDrawing?: (s: Stroke | null) => void;
  onPointer?: (p: { x: number; y: number } | null) => void;
  onSeek: (frame: number, drag: boolean) => void;
  onTick: (id: string) => void;
  onSplit: (v: number) => void;
  zoom: Zoom;
  onZoom: (z: Zoom) => void;
  guides: Pick<Prefs, "matte" | "matteOpacity" | "guideThirds" | "guideSafe" | "guideCenter">;
  wave?: Uint8Array | null;
  jumping: boolean;
  onJumping: (open: boolean) => void;
  /** Kept up to date with the fitted picture's size (for zoom keys). */
  fitted?: React.MutableRefObject<{ w: number; h: number; mediaW: number }>;
}

/** A mouse wheel (not a trackpad): whole lines, or big round steps with no sideways part. */
const isMouseWheel = (e: WheelEvent) => e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));

function useFollow(main: LoadedMedia, other: LoadedMedia | null, frame: number, offset: number) {
  useEffect(() => {
    if (!other?.player) return;
    other.player.follow(frame + offset);
  }, [other?.player, frame, offset, main.player]);
}

export function Viewer(props: Props) {
  const { media, meta, state, notes, activeNote, pending, tool, color, width, hold, ghost, strip, compare, live } = props;
  const frame = state?.frame ?? 0;
  useFollow(media, compare?.media ?? null, frame, compare?.offset ?? 0);
  const buffer = useBuffered(media.player);
  const [rect, setRect] = useState<Rect | null>(null);
  const { zoom, onZoom } = props;
  const stageRef = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; y: number; z: Zoom } | null>(null);
  const [panning, setPanning] = useState(false);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const rectRef = useRef(rect);
  rectRef.current = rect;
  if (props.fitted && rect) props.fitted.current = { w: rect.w, h: rect.h, mediaW: meta.width };

  /** Where the pointer is, from the fitted picture's center (the main view's). */
  const fromCenter = (clientX: number, clientY: number) => {
    const c = stageRef.current?.querySelector(".is-main .frame-canvas")?.getBoundingClientRect();
    const z = zoomRef.current;
    if (!c) return { px: 0, py: 0 };
    return { px: clientX - (c.left + c.width / 2 - z.x), py: clientY - (c.top + c.height / 2 - z.y) };
  };

  // Pinch (or Ctrl/⌘ + wheel, or a mouse wheel) zooms around the pointer; a trackpad scroll pans when zoomed in.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const r = rectRef.current;
      const z = zoomRef.current;
      if (!r) return;
      if (e.ctrlKey || e.metaKey || isMouseWheel(e)) {
        e.preventDefault();
        const { px, py } = fromCenter(e.clientX, e.clientY);
        const k = Math.exp(-e.deltaY * (e.ctrlKey && !isMouseWheel(e) ? 0.01 : 0.0025));
        onZoom(zoomAt(z, z.s * k, px, py, r.w, r.h));
      } else if (z.s > 1) {
        e.preventDefault();
        onZoom(clampPan({ s: z.s, x: z.x - e.deltaX, y: z.y - e.deltaY }, r.w, r.h));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onZoom]);

  // Drag to pan: the middle button any time; the left one when zoomed in and not drawing.
  const panDown = (e: React.PointerEvent) => {
    const z = zoomRef.current;
    if (!(e.button === 1 || (e.button === 0 && !tool && z.s > 1))) return;
    if ((e.target as HTMLElement).closest(".wipe-handle, .zoom-chip, .jump-box")) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pan.current = { x: e.clientX, y: e.clientY, z };
    setPanning(true);
  };
  const panMove = (e: React.PointerEvent) => {
    const p = pan.current;
    const r = rectRef.current;
    if (!p || !r) return;
    onZoom(clampPan({ s: p.z.s, x: p.z.x + e.clientX - p.x, y: p.z.y + e.clientY - p.y }, r.w, r.h));
  };
  const panUp = () => {
    pan.current = null;
    setPanning(false);
  };
  // Double-click: in to 200% where clicked, or back to fit.
  const dbl = (e: React.MouseEvent) => {
    const r = rectRef.current;
    if (tool || !r || (e.target as HTMLElement).closest(".wipe-handle, .zoom-chip, .jump-box")) return;
    if (!isFit(zoomRef.current)) onZoom(FIT);
    else {
      const { px, py } = fromCenter(e.clientX, e.clientY);
      onZoom(zoomAt(FIT, 2, px, py, r.w, r.h));
    }
  };

  const shown = drawingsAt(notes, frame, hold);
  const layers: Layer[] = shown.map((n) => ({ key: n.id, strokes: n.drawing, opacity: n.id === activeNote || shown.length === 1 ? 1 : 0.85 }));
  if (ghost && tool && tool !== "pointer") {
    // faint drawings from the frames just before and after, for drawing over motion
    for (const n of notes) if (n.drawing.length && Math.abs(n.frame - frame) <= 3 && !shown.includes(n)) layers.push({ key: `g${n.id}`, strokes: n.drawing, opacity: 0.25 });
  }
  if (pending.length) layers.push({ key: "pending", strokes: pending });
  if (live) layers.push(...live.layers);

  const ticks: Tick[] = notes.map((n) => ({ id: n.id, frame: n.frame, frameEnd: n.frameEnd, resolved: !!n.resolved, client: n.client }));
  const overlay = (r: Rect) => (
    <>
      <Guides rect={r} prefs={props.guides} />
      <DrawLayer rect={r} layers={layers} tool={tool} color={color} width={width} onStroke={props.onStroke} onDrawing={props.onDrawing} onPointer={props.onPointer} dots={live?.dots} />
    </>
  );
  const other = (r: Rect) => <Guides rect={r} prefs={props.guides} />;

  let stage;
  if (!compare) {
    stage = <FrameView media={media} pad={16} zoom={zoom} onRect={setRect} className="is-main" children={overlay} />;
  } else if (compare.mode === "side") {
    stage = (
      <div className="compare-side">
        <div className="compare-cell">
          <span className="compare-tag">{compare.mainLabel}</span>
          <FrameView media={media} pad={8} zoom={zoom} onRect={setRect} className="is-main" children={overlay} />
        </div>
        <div className="compare-cell">
          <span className="compare-tag">{compare.label}</span>
          <FrameView media={compare.media} pad={8} zoom={zoom} children={other} />
        </div>
      </div>
    );
  } else {
    const split = compare.split;
    stage = (
      <div className="compare-stack">
        <FrameView media={compare.media} pad={16} zoom={zoom} className="is-under" />
        <FrameView
          media={media}
          pad={16}
          zoom={zoom}
          className="is-main"
          onRect={setRect}
          clip={compare.mode === "wipe" ? `inset(0 ${(1 - split) * 100}% 0 0)` : undefined}
          opacity={compare.mode === "onion" ? compare.opacity : undefined}
          blend={compare.mode === "diff" ? "difference" : undefined}
          children={overlay}
        />
        {compare.mode === "wipe" && rect && (
          <div
            className="wipe-handle"
            // Where the split is on screen, zoomed or not.
            style={{ left: rect.x + rect.w / 2 + zoom.x + (split - 0.5) * rect.w * zoom.s, top: Math.max(0, rect.y + rect.h / 2 + zoom.y - (rect.h * zoom.s) / 2), height: Math.min(rect.h * zoom.s, rect.h + 2 * rect.y) }}
            onPointerDown={(e) => {
              e.stopPropagation();
              const target = e.currentTarget as HTMLElement;
              const box = target.parentElement!.getBoundingClientRect();
              target.setPointerCapture(e.pointerId);
              target.onpointermove = (ev) => props.onSplit(Math.max(0, Math.min(1, 0.5 + (ev.clientX - box.left - rect.x - rect.w / 2 - zoom.x) / (rect.w * zoom.s))));
              target.onpointerup = () => {
                target.onpointermove = null;
              };
            }}
          >
            <span className="wipe-tag is-left">{compare.mainLabel}</span>
            <span className="wipe-tag is-right">{compare.label}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="viewer">
      <div
        ref={stageRef}
        className={`stage ${zoom.s > 1 && !tool ? "can-pan" : ""} ${panning ? "is-panning" : ""}`}
        data-testid="stage"
        data-zoom={zoom.s}
        onPointerDown={panDown}
        onPointerMove={panMove}
        onPointerUp={panUp}
        onPointerCancel={panUp}
        onDoubleClick={dbl}
      >
        {stage}
        {!isFit(zoom) && rect && (
          <button className="zoom-chip" data-testid="zoom-chip" title="Fit to the window (Z)" onClick={() => onZoom(FIT)}>
            {percent(zoom, rect.w, meta.width)} · Fit
          </button>
        )}
        {props.jumping && meta.frames > 1 && <JumpBox meta={meta} frame={frame} onGo={(f) => props.onSeek(f, false)} onClose={() => props.onJumping(false)} />}
      </div>
      {meta.frames > 1 && (
        <Timeline meta={meta} frame={frame} loop={state?.loop ?? null} ticks={ticks} strip={strip} buffered={buffer} others={live?.others} wave={props.wave} onSeek={props.onSeek} onTick={props.onTick} onJump={() => props.onJumping(true)} />
      )}
    </div>
  );
}
