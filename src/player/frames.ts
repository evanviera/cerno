import type { VideoTrack } from "./demux";

// Decodes frames on demand with WebCodecs and keeps the ones near the
// playhead as ImageBitmaps. Work is done a GOP at a time (a keyframe and the
// frames that depend on it), because after a flush the decoder needs a
// keyframe again. Proxies use GOP 12, so any frame is at most 11 decodes
// away; the scrub proxy is all-intra, so every frame is one decode. A GOP's
// bytes are read from the source when it's decoded.

export interface FrameSourceOptions {
  /** Most decoded frames kept at once. */
  maxFrames?: number;
}

interface Gop {
  /** Decode positions [start, end). */
  start: number;
  end: number;
  /** Presentation indexes it covers. */
  frames: number[];
}

/**
 * Every copy Cerno makes is Rec. 709, limited range. Said here too, because
 * copies made on Windows before 0.4 don't say so themselves, and a small
 * picture that doesn't is taken for Rec. 601.
 */
const COPY_COLOR = { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false } as const;

function configOf(track: VideoTrack): VideoDecoderConfig {
  return { codec: track.codec, codedWidth: track.width, codedHeight: track.height, description: track.description, colorSpace: COPY_COLOR };
}

export class FrameSource {
  readonly count: number;
  readonly width: number;
  readonly height: number;
  private cache = new Map<number, ImageBitmap>();
  private gops: Gop[] = [];
  private gopOfFrame: number[] = [];
  private inflight = new Map<number, Promise<void>>();
  private queue: { gop: number; resolve: () => void; reject: (e: unknown) => void }[] = [];
  private busy = false;
  private decoder: VideoDecoder | null = null;
  /** Frames asked of the decoder, by presentation index; null means it never came back. */
  private pending = new Map<number, (f: VideoFrame | null) => void>();
  private maxFrames: number;
  private closed = false;
  /** Frames someone is waiting for, wherever the viewer is: never evicted before they're handed over. */
  private wanted = new Map<number, number>();
  /** The frame the viewer is on; eviction keeps frames near it. */
  focus = 0;

  constructor(
    private track: VideoTrack,
    options: FrameSourceOptions = {}
  ) {
    this.count = track.count;
    this.width = track.width;
    this.height = track.height;
    this.maxFrames = options.maxFrames ?? 72;
    let current: Gop | null = null;
    track.keys.forEach((key, d) => {
      if (key || !current) {
        current = { start: d, end: d + 1, frames: [] };
        this.gops.push(current);
      } else current.end = d + 1;
      const p = track.decodeToPresent[d];
      current.frames.push(p);
      this.gopOfFrame[p] = this.gops.length - 1;
    });
  }

  static async supported(track: VideoTrack): Promise<boolean> {
    if (typeof VideoDecoder === "undefined") return false;
    try {
      const r = await VideoDecoder.isConfigSupported(configOf(track));
      return !!r.supported;
    } catch {
      return false;
    }
  }

  private makeDecoder(): VideoDecoder {
    const dec = new VideoDecoder({
      output: (frame) => {
        let p = Math.round(frame.timestamp);
        // Frames come out in presentation order. If a decoder hands a
        // timestamp back changed, the frame is the earliest one still waiting.
        if (!this.pending.has(p) && this.pending.size) p = Math.min(...this.pending.keys());
        const done = this.pending.get(p);
        if (done) {
          this.pending.delete(p);
          done(frame);
        } else frame.close();
      },
      error: (e) => {
        console.error("Decoder error", e);
        this.decoder = null;
      }
    });
    dec.configure({ ...configOf(this.track), optimizeForLatency: true });
    return dec;
  }

  /** Where frame p's bytes start in the file. */
  byteAt(p: number): number {
    const t = this.track;
    return t.offsets[t.presentToDecode[Math.max(0, Math.min(this.count - 1, Math.round(p)))]] ?? 0;
  }

  /** The frames whose bytes all sit inside `held` (sorted byte ranges), as [first, last] runs. */
  framesIn(held: [number, number][]): [number, number][] {
    const t = this.track;
    const out: [number, number][] = [];
    if (!held.length) return out;
    let h = 0;
    let run: [number, number] | null = null;
    for (let d = 0; d < this.count; d += 1) {
      const a = t.offsets[d];
      const b = a + t.sizes[d];
      while (h < held.length && held[h][1] < b) h += 1;
      const inside = h < held.length && held[h][0] <= a && b <= held[h][1];
      const p = t.decodeToPresent[d];
      if (inside) {
        if (run && p === run[1] + 1) run[1] = p;
        else {
          run = [p, p];
          out.push(run);
        }
      } else run = null;
    }
    return out;
  }

  /** A decoded frame if it's ready now. */
  peek(p: number): ImageBitmap | null {
    return this.cache.get(p) ?? null;
  }

  has(p: number): boolean {
    return this.cache.has(p);
  }

  /** The frame, decoding its GOP if needed. `urgent` jumps the queue (a seek). */
  async frame(p: number, urgent = true): Promise<ImageBitmap | null> {
    p = Math.max(0, Math.min(this.count - 1, Math.round(p)));
    const hit = this.cache.get(p);
    if (hit) return hit;
    this.wanted.set(p, (this.wanted.get(p) ?? 0) + 1);
    try {
      await this.ensureGop(this.gopOfFrame[p], urgent);
      return this.cache.get(p) ?? null;
    } finally {
      const left = this.wanted.get(p)! - 1;
      if (left) this.wanted.set(p, left);
      else this.wanted.delete(p);
    }
  }

  /** Decode ahead (or behind, for reverse play) without waiting. */
  prefetch(from: number, direction: 1 | -1, gops = 2): void {
    const g = this.gopOfFrame[Math.max(0, Math.min(this.count - 1, Math.round(from)))];
    for (let i = 0; i <= gops; i += 1) {
      const target = g + i * direction;
      if (target < 0 || target >= this.gops.length) break;
      void this.ensureGop(target, false).catch(() => {});
    }
  }

  private ensureGop(g: number, urgent: boolean): Promise<void> {
    if (this.closed) return Promise.resolve();
    const gop = this.gops[g];
    if (!gop || gop.frames.every((p) => this.cache.has(p))) return Promise.resolve();
    const running = this.inflight.get(g);
    if (running) {
      if (urgent) this.bump(g);
      return running;
    }
    const promise = new Promise<void>((resolve, reject) => {
      const job = { gop: g, resolve, reject };
      if (urgent) {
        // A seek: drop prefetch work that hasn't started, it's for the old place.
        for (const j of this.queue.splice(0)) {
          this.inflight.delete(j.gop);
          j.resolve();
        }
        this.queue.unshift(job);
      } else this.queue.push(job);
    });
    this.inflight.set(g, promise);
    void this.pump();
    return promise;
  }

  private bump(g: number) {
    const i = this.queue.findIndex((j) => j.gop === g);
    if (i > 0) this.queue.unshift(...this.queue.splice(i, 1));
  }

  private async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length && !this.closed) {
        const job = this.queue.shift()!;
        try {
          await this.decodeGop(job.gop);
          job.resolve();
        } catch (e) {
          job.reject(e);
        } finally {
          this.inflight.delete(job.gop);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async decodeGop(g: number) {
    const gop = this.gops[g];
    const t = this.track;
    // The GOP's frames sit together in the file (with a little sound between), so one read covers them.
    let lo = Infinity;
    let hi = 0;
    for (let d = gop.start; d < gop.end; d += 1) {
      lo = Math.min(lo, t.offsets[d]);
      hi = Math.max(hi, t.offsets[d] + t.sizes[d]);
    }
    const bytes = await t.source.read(lo, hi - lo);
    if (this.closed) return;
    if (!this.decoder || this.decoder.state === "closed") this.decoder = this.makeDecoder();
    const dec = this.decoder;
    const waits: Promise<void>[] = [];
    try {
      for (let d = gop.start; d < gop.end; d += 1) {
        const p = t.decodeToPresent[d];
        const at = t.offsets[d] - lo;
        const data = bytes.subarray(at, at + t.sizes[d]);
        if (!this.cache.has(p)) {
          waits.push(
            new Promise<void>((resolve) => {
              this.pending.set(p, (frame) => {
                if (!frame) return resolve();
                createImageBitmap(frame)
                  .then((bmp) => {
                    if (this.closed) bmp.close();
                    else this.cache.set(p, bmp);
                  })
                  .catch(() => {})
                  .finally(() => {
                    frame.close();
                    resolve();
                  });
              });
            })
          );
        }
        // timestamp carries the presentation index, so output frames name themselves
        dec.decode(new EncodedVideoChunk({ type: d === gop.start ? "key" : "delta", timestamp: p, data }));
      }
      await dec.flush();
    } finally {
      // Whatever the decoder didn't hand back (or a decoder error) must not hang the queue.
      for (let d = gop.start; d < gop.end; d += 1) {
        const p = t.decodeToPresent[d];
        const left = this.pending.get(p);
        if (left) {
          this.pending.delete(p);
          left(null);
        }
      }
    }
    await Promise.all(waits);
    this.evict();
  }

  private evict() {
    if (this.cache.size <= this.maxFrames) return;
    const far = [...this.cache.keys()].filter((p) => !this.wanted.has(p)).sort((a, b) => Math.abs(b - this.focus) - Math.abs(a - this.focus));
    for (const p of far.slice(0, this.cache.size - this.maxFrames)) {
      this.cache.get(p)?.close();
      this.cache.delete(p);
    }
  }

  close() {
    this.closed = true;
    for (const j of this.queue.splice(0)) j.resolve();
    for (const b of this.cache.values()) b.close();
    this.cache.clear();
    try {
      this.decoder?.close();
    } catch {
      // already closed
    }
    this.decoder = null;
  }
}
