import { useEffect, useState } from "react";
import type { MediaMeta, Stroke } from "../types";
import { useBuffered, type LoadedMedia } from "../player/useMedia.js";
import type { PlayerState } from "../player/player";
import type { Note } from "../lib/state";
import { drawingsAt } from "../lib/state.js";
import { DrawLayer, type Dot, type Layer, type Tool } from "./DrawLayer.js";
import { FrameView, type Rect } from "./FrameView.js";
import { Timeline, type Tick } from "./Timeline.js";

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
}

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
    <DrawLayer rect={r} layers={layers} tool={tool} color={color} width={width} onStroke={props.onStroke} onDrawing={props.onDrawing} onPointer={props.onPointer} dots={live?.dots} />
  );

  let stage;
  if (!compare) {
    stage = <FrameView media={media} pad={16} onRect={setRect} children={overlay} />;
  } else if (compare.mode === "side") {
    stage = (
      <div className="compare-side">
        <div className="compare-cell">
          <span className="compare-tag">{compare.mainLabel}</span>
          <FrameView media={media} pad={8} children={overlay} />
        </div>
        <div className="compare-cell">
          <span className="compare-tag">{compare.label}</span>
          <FrameView media={compare.media} pad={8} />
        </div>
      </div>
    );
  } else {
    const split = compare.split;
    stage = (
      <div className="compare-stack">
        <FrameView media={compare.media} pad={16} className="is-under" />
        <FrameView
          media={media}
          pad={16}
          onRect={setRect}
          clip={compare.mode === "wipe" ? `inset(0 ${(1 - split) * 100}% 0 0)` : undefined}
          opacity={compare.mode === "onion" ? compare.opacity : undefined}
          blend={compare.mode === "diff" ? "difference" : undefined}
          children={overlay}
        />
        {compare.mode === "wipe" && rect && (
          <div
            className="wipe-handle"
            style={{ left: rect.x + rect.w * split, top: rect.y, height: rect.h }}
            onPointerDown={(e) => {
              const target = e.currentTarget as HTMLElement;
              const box = target.parentElement!.getBoundingClientRect();
              target.setPointerCapture(e.pointerId);
              target.onpointermove = (ev) => props.onSplit(Math.max(0, Math.min(1, (ev.clientX - box.left - rect.x) / rect.w)));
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
      <div className="stage" data-testid="stage">
        {stage}
      </div>
      {meta.frames > 1 && <Timeline meta={meta} frame={frame} loop={state?.loop ?? null} ticks={ticks} strip={strip} buffered={buffer} others={live?.others} onSeek={props.onSeek} onTick={props.onTick} />}
    </div>
  );
}
