import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { MediaMeta } from "../types";
import { timecodeAt } from "../lib/timecode.js";
import { Waveform } from "./Waveform.js";

export interface Tick {
  id: string;
  frame: number;
  frameEnd?: number;
  resolved: boolean;
  client?: boolean;
}

interface Props {
  meta: MediaMeta;
  frame: number;
  loop: { in: number; out: number } | null;
  ticks: Tick[];
  /** strip.jpg URL: 20 frames side by side, for the hover preview. */
  strip?: string | null;
  /** Frames held in memory, ready to scrub ([first, last] runs). */
  buffered?: [number, number][];
  /** Other people's playheads in a live session. */
  others?: { key: string; frame: number; color: string }[];
  /** The sound's waveform (wave.bin), drawn under the track. */
  wave?: Uint8Array | null;
  onSeek: (frame: number, drag: boolean) => void;
  onTick?: (id: string) => void;
  onScrubEnd?: () => void;
  /** Click the frame number: go to a frame or timecode. */
  onJump?: () => void;
}

export function Timeline({ meta, frame, loop, ticks, strip, buffered = [], others = [], wave, onSeek, onTick, onScrubEnd, onJump }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // Where the pointer put the playhead. The playhead and the frame number follow
  // the pointer at once; the picture catches up as frames decode. Kept after
  // letting go until the exact frame is on screen, so the playhead never jumps back.
  const [dragAt, setDragAt] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  // Read by the handlers: a press and release can land before React renders the first.
  const held = useRef(false);
  const last = Math.max(1, meta.frames - 1);
  const pct = (f: number) => `${(f / last) * 100}%`;
  const shown = dragAt ?? frame;

  useEffect(() => {
    if (dragAt === null || held.current) return;
    if (frame === dragAt) {
      setDragAt(null);
      return;
    }
    const t = setTimeout(() => setDragAt(null), 600);
    return () => clearTimeout(t);
  }, [frame, dragAt]);

  const frameAt = (clientX: number) => {
    const b = bar.current!.getBoundingClientRect();
    return Math.round(Math.max(0, Math.min(1, (clientX - b.left) / b.width)) * last);
  };

  const down = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    held.current = true;
    const f = frameAt(e.clientX);
    setDragging(true);
    setHover(null);
    setDragAt(f);
    onSeek(f, true);
  };
  const move = (e: RPointerEvent) => {
    const f = frameAt(e.clientX);
    if (!held.current) {
      setHover(f);
      return;
    }
    setDragAt(f);
    onSeek(f, true);
  };
  const up = (e: RPointerEvent) => {
    if (!held.current) return;
    const f = frameAt(e.clientX);
    held.current = false;
    setDragging(false);
    setDragAt(f);
    onSeek(f, false);
    onScrubEnd?.();
  };

  const tile = hover !== null && strip ? Math.min(19, Math.floor((hover / last) * 20)) : null;

  return (
    <div className={`timeline ${wave ? "has-wave" : ""}`}>
      <button className="timeline-read" onClick={onJump} title="Go to a frame or timecode (G)" data-testid="jump-open">
        {/* As wide as the longest frame number, so the bar never shifts while the number changes. */}
        <span className="tc tc-frame" data-testid="frame-number" style={{ minWidth: `${String(meta.frames).length}ch` }}>
          {shown + 1}
        </span>
        <span className="tc-sep">/ {meta.frames}</span>
        <span className="tc" data-testid="timecode">
          {timecodeAt(shown, meta.fps, meta.timecode)}
        </span>
      </button>
      <div
        ref={bar}
        className={`timeline-bar ${dragging ? "is-dragging" : ""}`}
        data-testid="timeline"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => setHover(null)}
      >
        {wave && <Waveform peaks={wave} />}
        <div className="timeline-track" />
        {buffered.map(([a, b]) => (
          <div key={a} className="timeline-buffer" style={{ left: pct(a), width: `calc(${pct(b)} - ${pct(a)})` }} />
        ))}
        {loop && <div className="timeline-loop" style={{ left: pct(loop.in), width: `calc(${pct(loop.out)} - ${pct(loop.in)})` }} />}
        {ticks.map((t) => (
          <button
            key={t.id}
            className={`tick ${t.resolved ? "is-resolved" : ""} ${t.client ? "is-client" : ""}`}
            style={{ left: pct(t.frame), width: t.frameEnd ? `max(3px, calc(${pct(t.frameEnd)} - ${pct(t.frame)}))` : undefined }}
            title={`Note at ${timecodeAt(t.frame, meta.fps, meta.timecode)}, frame ${t.frame + 1}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onTick?.(t.id)}
          />
        ))}
        {others.map((o) => (
          <div key={o.key} className="playhead-other" style={{ left: pct(o.frame), ["--who" as string]: o.color }} />
        ))}
        <div className="playhead" data-testid="playhead" style={{ left: pct(shown) }} />
        {hover !== null && (
          <div className="timeline-hover" style={{ left: pct(hover) }}>
            {tile !== null && <div className="timeline-thumb" style={{ backgroundImage: `url(${strip})`, backgroundPosition: `${(tile / 19) * 100}% 0` }} />}
            <span className="timeline-at" data-testid="hover-at">
              {timecodeAt(hover, meta.fps, meta.timecode)} <i>{hover + 1}</i>
            </span>
          </div>
        )}
      </div>
      <div className="timeline-read is-right">
        <span className="tc-sep">{timecodeAt(meta.frames - 1, meta.fps, meta.timecode)}</span>
      </div>
    </div>
  );
}
