import { demux } from "./demux.js";
import { FrameSource } from "./frames.js";

// One loaded version: the review proxy (full size, GOP 12), the scrub proxy
// (small, all-intra) and the audio. The player owns the clock. While playing
// it shows the newest decoded frame at or before where the clock says it
// should be, so a slow decoder drops frames instead of drifting out of sync
// (that matters in a live session). Paused, it always lands on the exact frame.

export interface PlayerSources {
  review: ArrayBuffer;
  scrub?: ArrayBuffer | null;
  /** Frame rate as a ratio. */
  fps: [number, number];
  /** Known frame count from meta.json; the track's own count wins if they differ. */
  frames?: number;
  audio?: boolean;
}

export interface PlayerState {
  frame: number;
  playing: boolean;
  /** 1 forward, -1 reverse, 2 double... */
  rate: number;
  loop: { in: number; out: number } | null;
  looping: boolean;
  muted: boolean;
  /** True while the shown frame is the small scrub frame. */
  scrubbing: boolean;
}

type Listener = (s: PlayerState) => void;

export class Player {
  readonly count: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  private full: FrameSource;
  private scrub: FrameSource | null;
  private audioCtx: AudioContext | null = null;
  private audioBuf: AudioBuffer | null = null;
  private audioNode: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private listeners = new Set<Listener>();
  private raf = 0;
  /** Clock anchor: at `t0` (ms, performance.now) we were at frame `f0`. */
  private t0 = 0;
  private f0 = 0;
  private shown: ImageBitmap | null = null;
  private seekToken = 0;
  /** The frame asked for last (state.frame is the one on screen). */
  private target = 0;
  state: PlayerState = { frame: 0, playing: false, rate: 1, loop: null, looping: true, muted: false, scrubbing: false };
  /** Called with the bitmap to draw whenever the picture changes. */
  onPicture: ((bmp: ImageBitmap) => void) | null = null;

  private constructor(full: FrameSource, scrub: FrameSource | null, fps: number) {
    this.full = full;
    this.scrub = scrub;
    this.count = full.count;
    this.fps = fps;
    this.width = full.width;
    this.height = full.height;
  }

  static async load(src: PlayerSources, opts: { maxFrames?: number } = {}): Promise<Player> {
    const track = await demux(src.review);
    if (!(await FrameSource.supported(track))) throw new Error(`This computer can't decode ${track.codec}`);
    const full = new FrameSource(track, { maxFrames: opts.maxFrames });
    let scrub: FrameSource | null = null;
    if (src.scrub) {
      try {
        const st = await demux(src.scrub);
        if (st.decodeOrder.length === track.decodeOrder.length && (await FrameSource.supported(st))) scrub = new FrameSource(st, { maxFrames: 400 });
      } catch {
        scrub = null;
      }
    }
    const fps = src.fps[1] ? src.fps[0] / src.fps[1] : track.fps;
    const player = new Player(full, scrub, fps);
    if (src.audio) void player.loadAudio(src.review);
    await player.seek(0);
    return player;
  }

  private async loadAudio(buffer: ArrayBuffer) {
    try {
      this.audioCtx = new AudioContext();
      this.audioBuf = await this.audioCtx.decodeAudioData(buffer.slice(0));
      this.gain = this.audioCtx.createGain();
      this.gain.connect(this.audioCtx.destination);
      this.gain.gain.value = this.state.muted ? 0 : 1;
    } catch {
      this.audioBuf = null;
    }
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private emit(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  private clamp(f: number) {
    return Math.max(0, Math.min(this.count - 1, Math.round(f)));
  }

  private show(bmp: ImageBitmap | null, frame: number, scrubbing: boolean) {
    if (bmp && bmp !== this.shown) {
      this.shown = bmp;
      this.onPicture?.(bmp);
    }
    if (frame !== this.state.frame || scrubbing !== this.state.scrubbing) this.emit({ frame, scrubbing });
  }

  /** The picture for the current frame, for redraws (resize, overlays). */
  picture(): ImageBitmap | null {
    return this.full.peek(this.state.frame) ?? this.scrub?.peek(this.state.frame) ?? this.shown;
  }

  /** Go to a frame exactly. While dragging, pass `drag` so the scrub frame shows first. */
  async seek(frame: number, drag = false): Promise<void> {
    const f = this.clamp(frame);
    const token = ++this.seekToken;
    this.target = f;
    this.full.focus = f;
    if (this.state.playing) {
      this.f0 = f;
      this.t0 = performance.now();
      this.restartAudio();
    }
    const ready = this.full.peek(f);
    if (ready) {
      this.show(ready, f, false);
      return;
    }
    if (this.scrub) {
      this.scrub.focus = f;
      const small = this.scrub.peek(f) ?? (drag ? await this.scrub.frame(f) : null);
      if (token !== this.seekToken) return;
      if (small) this.show(small, f, true);
      if (drag) {
        // the full frame lands a moment later, unless the playhead moved on
        void this.full.frame(f).then((bmp) => token === this.seekToken && this.show(bmp, f, false));
        return;
      }
    }
    const bmp = await this.full.frame(f);
    if (token !== this.seekToken) return;
    this.show(bmp, f, false);
  }

  /** Show `frame` once it's decoded, without cancelling other work (the second version in compare). */
  follow(frame: number) {
    const f = this.clamp(frame);
    this.target = f;
    this.full.focus = f;
    this.full.prefetch(f, 1, 2);
    const ready = this.full.peek(f);
    if (ready) {
      this.show(ready, f, false);
      return;
    }
    const token = ++this.seekToken;
    void this.full.frame(f, false).then((bmp) => token === this.seekToken && this.show(bmp, f, false));
  }

  /** Step from the frame asked for last, so quick presses add up while frames decode. */
  step(delta: number) {
    if (this.state.playing) this.pause();
    return this.seek(this.target + delta);
  }

  play(rate = this.state.rate || 1) {
    if (this.count <= 1) return;
    let start = this.state.frame;
    const loop = this.state.loop;
    if (rate > 0 && start >= (loop?.out ?? this.count - 1)) start = loop?.in ?? 0;
    if (rate < 0 && start <= (loop?.in ?? 0)) start = loop?.out ?? this.count - 1;
    this.f0 = start;
    this.t0 = performance.now();
    this.emit({ playing: true, rate });
    this.restartAudio();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.tick);
  }

  pause() {
    if (!this.state.playing) return;
    cancelAnimationFrame(this.raf);
    this.stopAudio();
    const f = this.clamp(this.clockFrame());
    this.emit({ playing: false });
    void this.seek(f);
  }

  toggle() {
    if (this.state.playing) this.pause();
    else this.play(this.state.rate > 0 ? this.state.rate : 1);
  }

  /** Change speed without a jump (live sessions nudge by a few percent). */
  setRate(rate: number) {
    if (this.state.playing) {
      this.f0 = this.clockFrame();
      this.t0 = performance.now();
    }
    this.emit({ rate });
    if (this.state.playing) this.restartAudio();
  }

  setLoop(loop: PlayerState["loop"]) {
    this.emit({ loop: loop && loop.out > loop.in ? loop : null });
  }

  setLooping(on: boolean) {
    this.emit({ looping: on });
  }

  setMuted(muted: boolean) {
    if (this.gain) this.gain.gain.value = muted ? 0 : 1;
    this.emit({ muted });
  }

  /** Where the clock says we are (fractional frame). */
  clockFrame(now = performance.now()): number {
    if (!this.state.playing) return this.state.frame;
    return this.f0 + ((now - this.t0) / 1000) * this.fps * this.state.rate;
  }

  private tick = () => {
    if (!this.state.playing) return;
    const rate = this.state.rate;
    const lo = this.state.loop?.in ?? 0;
    const hi = this.state.loop?.out ?? this.count - 1;
    let target = Math.floor(this.clockFrame() + 1e-6);
    if (rate > 0 && target > hi) {
      if (this.state.looping) {
        this.f0 = lo;
        this.t0 = performance.now();
        target = lo;
        this.restartAudio();
      } else {
        this.emit({ playing: false });
        this.stopAudio();
        void this.seek(hi);
        return;
      }
    } else if (rate < 0 && target < lo) {
      if (this.state.looping) {
        this.f0 = hi;
        this.t0 = performance.now();
        target = hi;
      } else {
        this.emit({ playing: false });
        void this.seek(lo);
        return;
      }
    }
    target = this.clamp(target);
    this.full.focus = target;
    this.full.prefetch(target, rate > 0 ? 1 : -1, Math.abs(rate) > 1.5 ? 4 : 2);
    // The newest ready frame at or before the target (or after, in reverse).
    let shown: ImageBitmap | null = null;
    let at = target;
    for (let k = 0; k < 24; k += 1) {
      const f = target - k * Math.sign(rate);
      if (f < 0 || f >= this.count) break;
      const b = this.full.peek(f);
      if (b) {
        shown = b;
        at = f;
        break;
      }
    }
    if (shown) this.show(shown, at, false);
    else if (this.state.frame !== target) this.emit({ frame: target });
    this.raf = requestAnimationFrame(this.tick);
  };

  private restartAudio() {
    this.stopAudio();
    if (!this.audioCtx || !this.audioBuf || !this.state.playing || this.state.rate <= 0) return;
    void this.audioCtx.resume();
    const node = this.audioCtx.createBufferSource();
    node.buffer = this.audioBuf;
    node.playbackRate.value = this.state.rate;
    node.connect(this.gain!);
    const offset = this.clockFrame() / this.fps;
    if (offset < this.audioBuf.duration) node.start(0, offset);
    this.audioNode = node;
  }

  private stopAudio() {
    try {
      this.audioNode?.stop();
    } catch {
      // not started
    }
    this.audioNode?.disconnect();
    this.audioNode = null;
  }

  /** Decoded full-size frame as a bitmap (exports, Locus, Limn cards). */
  async exactFrame(frame: number): Promise<ImageBitmap | null> {
    return this.full.frame(this.clamp(frame));
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.stopAudio();
    void this.audioCtx?.close();
    this.full.close();
    this.scrub?.close();
    this.listeners.clear();
    this.onPicture = null;
  }
}
