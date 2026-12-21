import { useEffect, useRef } from "react";

// The sound's waveform under the timeline (wave.bin: one peak 0–255 per
// bucket across the whole item), mirrored around the track.

export function Waveform({ peaks }: { peaks: Uint8Array }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(c.clientWidth * dpr));
      const h = Math.max(1, Math.round(c.clientHeight * dpr));
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      if (!ctx || !peaks.length) return;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = getComputedStyle(c).color;
      const mid = h / 2;
      const per = peaks.length / w;
      for (let x = 0; x < w; x += 1) {
        let top = 0;
        const end = Math.min(peaks.length, Math.ceil((x + 1) * per));
        for (let i = Math.floor(x * per); i < end; i += 1) if (peaks[i] > top) top = peaks[i];
        const half = Math.max(0.5, (top / 255) * mid);
        ctx.fillRect(x, mid - half, 1, half * 2);
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [peaks]);
  return <canvas ref={ref} className="timeline-wave" data-testid="waveform" aria-hidden />;
}
