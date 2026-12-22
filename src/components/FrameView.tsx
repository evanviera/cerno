import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { LoadedMedia } from "../player/useMedia";
import { FIT, isFit, type Zoom } from "../lib/zoom.js";

// Draws a version's current picture, fitted to the space it has, on a
// neutral background. Overlays (drawings, the laser pointer) get the frame's
// rectangle so they line up with the picture exactly.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function fit(boxW: number, boxH: number, w: number, h: number, pad = 0): Rect {
  const bw = Math.max(1, boxW - pad * 2);
  const bh = Math.max(1, boxH - pad * 2);
  const s = Math.min(bw / w, bh / h);
  const fw = Math.round(w * s);
  const fh = Math.round(h * s);
  return { x: Math.round((boxW - fw) / 2), y: Math.round((boxH - fh) / 2), w: fw, h: fh };
}

interface Props {
  media: LoadedMedia;
  className?: string;
  /** Clip the picture (compare wipe): a CSS clip-path. */
  clip?: string;
  opacity?: number;
  blend?: "difference";
  pad?: number;
  /** Zoomed in: the picture and everything over it scale together. */
  zoom?: Zoom;
  children?: (rect: Rect) => ReactNode;
  onRect?: (rect: Rect) => void;
  /** Shown while the picture is on its way (a cloud drive bringing the copy down). */
  poster?: string | null;
}

export function FrameView({ media, className, clip, opacity, blend, pad = 0, zoom = FIT, children, onRect, poster }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const rect = fit(size.w, size.h, media.width, media.height, pad);
  const dpr = window.devicePixelRatio || 1;
  // Pixels the canvas holds: the fitted size, more when zoomed in (in steps,
  // so a pinch doesn't reallocate it every frame), never past the picture's own.
  const fitted = rect.w * dpr;
  const pxW = Math.max(1, Math.round(Math.min(Math.max(media.width, fitted), fitted * 2 ** Math.ceil(Math.log2(Math.max(1, zoom.s))))));
  const pxH = Math.max(1, Math.round((pxW * rect.h) / Math.max(1, rect.w)));

  useEffect(() => {
    onRect?.(rect);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rect.x, rect.y, rect.w, rect.h]);

  // Paint whenever the player has a new picture, or the size changes.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = pxW;
    c.height = pxH;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    const paint = (src: CanvasImageSource | null, frame?: number) => {
      if (!src) return;
      ctx.drawImage(src, 0, 0, c.width, c.height);
      // Which frame the picture is (the scrub benchmark reads it).
      if (frame !== undefined) c.dataset.frame = String(frame);
    };
    if (media.still) {
      paint(media.still);
      return;
    }
    const p = media.player;
    if (!p) {
      ctx.clearRect(0, 0, c.width, c.height);
      return;
    }
    paint(p.picture(), p.state.frame);
    p.onPicture = paint;
    return () => {
      if (p.onPicture === paint) p.onPicture = null;
    };
  }, [media.player, media.still, pxW, pxH]);

  return (
    <div ref={box} className={`frame-view ${className ?? ""}`}>
      {/* The blend sits on the wrapper: a zoom's transform would otherwise keep the difference from reaching the picture under it. */}
      <div
        className="frame-zoom"
        style={{ mixBlendMode: blend, ...(isFit(zoom) ? {} : { transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`, transformOrigin: `${rect.x + rect.w / 2}px ${rect.y + rect.h / 2}px` }) }}
      >
        <canvas
          ref={canvas}
          className={`frame-canvas ${zoom.s >= 4 ? "is-pixels" : ""}`}
          data-testid="frame-canvas"
          data-ready={!media.loading && !media.error && (media.player || media.still) ? "yes" : "no"}
          style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, clipPath: clip, opacity }}
        />
        {children && rect.w > 1 && children(rect)}
      </div>
      {media.loading && (
        <div className={`frame-wait ${poster ? "has-poster" : ""}`} style={{ padding: pad }}>
          {poster && <img src={poster} alt="" draggable={false} data-testid="frame-poster" />}
          <span>Loading…</span>
        </div>
      )}
      {media.error && <div className="frame-wait">{media.error}</div>}
    </div>
  );
}
