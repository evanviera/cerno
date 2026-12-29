import { makeAudio, type AudioInput, type AudioOut } from "./audio.js";
import { buffered, isBuffered, type Buffered, type ByteSource } from "./bytes.js";
import { demux } from "./demux.js";
import { FrameSource } from "./frames.js";

// One loaded version: the review proxy (full size, GOP 12), the scrub proxy
// (small, all-intra) and the audio. The player owns the clock. While playing
// it shows the newest decoded frame at or before where the clock says it
// should be, so a slow decoder drops frames instead of drifting out of sync
// (that matters in a live session). Paused, it always lands on the exact frame.
// While the playhead is dragged it shows whatever is quickest (a frame already
// decoded, else the scrub copy's frame), every time one lands, and the exact
// full frame once the pointer rests. Both copies are buffered in memory
// around the playhead (bytes.ts), which is what the timeline's buffer shows.

export interface PlayerSources {
  review: ByteSource;
  scrub?: ByteSource | null;
  /** Frame rate as a ratio. */
  fps: [number, number];
  /** Known frame count from meta.json; the track's own count wins if they differ. */
  frames?: number;
  audio?: AudioInput | null;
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
  /** Playing, but held until more of the copy has come over the network. */
  waiting: boolean;
}

type Listener = (s: PlayerState) => void;

/**
 * Bytes of each copy kept in memory. The scrub copy is held whole up to this
 * (a 97-minute cut's is 430 MB), so dragging anywhere never waits on the
 * disk; the review copy around the playhead (about 7 minutes at 1080p).
 */
const REVIEW_BUFFER = 512 << 20;
const SCRUB_BUFFER = 1024 << 20;
/**
 * With a scrub copy to drag on, the review copy reads ahead only this far
 * around the playhead (about 100 s at 1080p); what it read stays held up to
 * REVIEW_BUFFER. Filling all 512 MB again after every click would read
 * gigabytes from a cloud drive for frames nobody looks at.
 */
const REVIEW_REACH = 128 << 20;
/**
 * In a client's browser every byte is a download, so it reads less ahead: about
 * 40 s of the review copy (some 10 Mbit/s), and the scrub copy (2 Mbit/s) for a
 * few minutes around, once the review copy has 10 s.
 */
const REMOTE = {
  review: { buffer: 192 << 20, reach: 48 << 20, pace: { seconds: 0.8, after: 0 } },
  scrub: { buffer: 192 << 20, reach: 64 << 20, pace: { seconds: 4, after: 10 } }
};
export function remoteBuffer(src: ByteSource, kind: "review" | "scrub", share = 1): Buffered {
  const { buffer, reach, pace } = REMOTE[kind];
  return buffered(src, buffer / share, reach / share, pace);
}
/** Played over the network: how much must be here before it goes on after running dry, and how long the picture waits for its sound. */
const RESUME_SECONDS = 1.5;
const SOUND_WAIT_MS = 1500;
/** Sound that starts this far behind the picture catches up to it. */
const LATE_SECONDS = 0.25;
/** While dragging, the frame number reaches the screen at most this often (the picture itself paints at once). */
const DRAG_STATE_MS = 33;
/** How long the pointer rests on a frame, mid-drag, before the full frame is decoded. */
const SETTLE_MS = 90;

export class Player {
  readonly count: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  private full: FrameSource;
  private scrub: FrameSource | null;
  private audio: AudioOut | null = null;
  private dead = false;
  private listeners = new Set<Listener>();
  private raf = 0;
  /** Clock anchor: at `t0` (ms, performance.now) we were at frame `f0`. */
  private t0 = 0;
  private f0 = 0;
  private shown: ImageBitmap | null = null;
  private seekToken = 0;
  /** Every request to show a frame gets a number; a drag result shows only if nothing newer is on screen. */
  private asked = 0;
  private onScreen = 0;
  private settle: ReturnType<typeof setTimeout> | null = null;
  private buffers: Buffered[] = [];
  private bufferListeners = new Set<() => void>();
  /** True from the first drag step until an exact seek or play. */
  private dragging = false;
  private notifyRaf = 0;
  private notifiedAt = 0;
  /** The frame asked for last (state.frame is the one on screen). */
  private target = 0;
  state: PlayerState = { frame: 0, playing: false, rate: 1, loop: null, looping: true, muted: false, scrubbing: false, waiting: false };
  /** Called with the bitmap to draw, and its frame, whenever the picture changes. */
  onPicture: ((bmp: ImageBitmap, frame: number) => void) | null = null;

  private constructor(full: FrameSource, scrub: FrameSource | null, fps: number, buffers: Buffered[]) {
    this.full = full;
    this.scrub = scrub;
    this.buffers = buffers;
    buffers.forEach((b) => this.watch(b));
    this.count = full.count;
    this.fps = fps;
    this.width = full.width;
    this.height = full.height;
  }

  private watch(b: Buffered) {
    b.onChange = () => this.bufferListeners.forEach((l) => l());
  }

  /** `lean`: a second copy on screen (compare), with smaller buffers. */
  static async load(src: PlayerSources, opts: { maxFrames?: number; lean?: boolean } = {}): Promise<Player> {
    const share = opts.lean ? 4 : 1;
    const remote = !!src.review.remote;
    const review = isBuffered(src.review) ? src.review : remote ? remoteBuffer(src.review, "review", share) : buffered(src.review, REVIEW_BUFFER / share);
    const buffers = [review];
    try {
      const track = await demux(review);
      if (!(await FrameSource.supported(track))) throw new Error(`This computer can't decode ${track.codec}`);
      const full = new FrameSource(track, { maxFrames: opts.maxFrames });
      const small = src.scrub ? await openScrub(src.scrub, track.count, share) : null;
      if (small) {
        buffers.push(small.bytes);
        if (!remote) review.setReach(REVIEW_REACH / share);
      }
      const fps = src.fps[1] ? src.fps[0] / src.fps[1] : track.fps;
      const player = new Player(full, small?.frames ?? null, fps, buffers);
      player.lean = share;
      player.remote = remote;
      return await Player.start(player, src);
    } catch (e) {
      buffers.forEach((b) => b.close());
      throw e;
    }
  }

  private lean = 1;
  /** The copies come over the network as they play (a client link). */
  private remote = false;
  /** Until then, the picture waits for its sound to start. */
  private soundBy = 0;
  /** The sound missed that, so it joins where the picture is now rather than pulling it back (a few tries at most). */
  private soundLate = false;
  private soundJoins = 0;

  /** True once the small all-intra copy is in use for dragging. */
  get hasScrub(): boolean {
    return !!this.scrub;
  }

  /** A scrub copy that arrived after loading (made for an older item while it was open). */
  async attachScrub(src: ByteSource): Promise<boolean> {
    if (this.scrub || this.dead) return false;
    const small = await openScrub(src, this.count, this.lean);
    if (!small) return false;
    if (this.scrub || this.dead) {
      small.frames.close();
      small.bytes.close();
      return false;
    }
    this.scrub = small.frames;
    this.buffers[1] = small.bytes;
    this.buffers[0]?.setReach(REVIEW_REACH / this.lean);
    this.watch(small.bytes);
    this.focusAt(this.target);
    this.bufferListeners.forEach((l) => l());
    return true;
  }

  private static async start(player: Player, src: PlayerSources): Promise<Player> {
    if (src.audio) void player.loadAudio(src.audio);
    await player.seek(0);
    return player;
  }

  private async loadAudio(input: AudioInput) {
    const audio = await makeAudio(input, this.state.muted);
    if (this.dead) {
      audio?.destroy();
      return;
    }
    this.audio = audio;
    this.restartAudio();
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private emit(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    // Mid-drag, only the frame changes: tell the UI at most every DRAG_STATE_MS,
    // so re-rendering the screen never competes with the pointer.
    const frameOnly = Object.keys(patch).every((k) => k === "frame" || k === "scrubbing");
    if (this.dragging && frameOnly) {
      if (!this.notifyRaf) this.notifyRaf = requestAnimationFrame(this.notifyLater);
      return;
    }
    this.notifyNow();
  }

  private notifyLater = () => {
    this.notifyRaf = 0;
    if (performance.now() - this.notifiedAt < DRAG_STATE_MS) {
      this.notifyRaf = requestAnimationFrame(this.notifyLater);
      return;
    }
    this.notifyNow();
  };

  private notifyNow() {
    if (this.notifyRaf) cancelAnimationFrame(this.notifyRaf);
    this.notifyRaf = 0;
    this.notifiedAt = performance.now();
    for (const l of this.listeners) l(this.state);
  }

  private clamp(f: number) {
    return Math.max(0, Math.min(this.count - 1, Math.round(f)));
  }

  private show(bmp: ImageBitmap | null, frame: number, scrubbing: boolean) {
    if (bmp && bmp !== this.shown) {
      this.shown = bmp;
      this.onPicture?.(bmp, frame);
    }
    if (frame !== this.state.frame || scrubbing !== this.state.scrubbing) this.emit({ frame, scrubbing });
  }

  /** The picture for the current frame, for redraws (resize, overlays). */
  /** Played forward to the end with looping off (playing a list through moves on). */
  onEnd: (() => void) | null = null;

  picture(): ImageBitmap | null {
    return this.full.peek(this.state.frame) ?? this.scrub?.peek(this.state.frame) ?? this.shown;
  }

  /**
   * Keep the buffers filling around frame f. Mid-drag (`drag`) the review
   * copy's buffer stays where it is when there's a scrub copy to drag on:
   * chasing the pointer would throw away what's held and compete with the
   * reads the drag needs. It moves when the pointer rests.
   */
  private focusAt(f: number, drag = false) {
    if (this.scrub) {
      this.scrub.focus = f;
      this.buffers[1]?.focusAt(this.scrub.byteAt(f));
      if (drag) return;
    }
    this.full.focus = f;
    this.buffers[0]?.focusAt(this.full.byteAt(f));
  }

  /** Go to a frame exactly. While dragging, pass `drag`: the quickest picture shows first. */
  async seek(frame: number, drag = false): Promise<void> {
    const f = this.clamp(frame);
    if (drag) return this.dragTo(f);
    if (this.settle) clearTimeout(this.settle);
    this.settle = null;
    this.dragging = false;
    const token = ++this.seekToken;
    const asked = ++this.asked;
    this.target = f;
    this.focusAt(f);
    if (this.state.playing) {
      this.f0 = f;
      this.t0 = performance.now();
      this.restartAudio();
    }
    const ready = this.full.peek(f);
    if (ready) {
      this.showAsked(asked, ready, f, false);
      this.landed(f);
      return;
    }
    const small = this.scrub?.peek(f);
    if (small) this.showAsked(asked, small, f, true);
    // From a link this can take a moment: say so, since the last picture is still up.
    else if (this.remote && !this.state.playing) this.emit({ waiting: true });
    const bmp = await this.full.frame(f).catch(() => null);
    if (token !== this.seekToken) return;
    this.showAsked(asked, bmp, f, false);
    this.landed(f);
  }

  /** The exact frame is up. Paused over the network, have the sound for here on its way before they press play. */
  private landed(f: number) {
    if (!this.remote || this.state.playing) return;
    if (this.state.waiting) this.emit({ waiting: false });
    this.audio?.cue(f / this.fps);
  }

  /**
   * One step of a drag. Whatever lands first is shown, as long as nothing
   * newer is on screen, so the picture keeps up with the pointer instead of
   * waiting for it to stop. The full frame follows when the pointer rests.
   */
  private dragTo(f: number) {
    const asked = ++this.asked;
    ++this.seekToken;
    this.target = f;
    this.dragging = true;
    this.focusAt(f, true);
    if (this.state.playing) {
      this.f0 = f;
      this.t0 = performance.now();
      this.restartAudio();
    }
    if (this.settle) clearTimeout(this.settle);
    this.settle = setTimeout(() => {
      this.settle = null;
      if (this.target === f) void this.seek(f);
    }, SETTLE_MS);
    const ready = this.full.peek(f) ?? null;
    if (ready) return this.showAsked(asked, ready, f, false);
    const small = this.scrub?.peek(f) ?? null;
    if (small) return this.showAsked(asked, small, f, true);
    const from = this.scrub ?? this.full;
    void from
      .frame(f)
      .then((bmp) => bmp && this.showAsked(asked, bmp, f, from === this.scrub))
      .catch(() => {});
  }

  private showAsked(asked: number, bmp: ImageBitmap | null, f: number, small: boolean) {
    if (this.dead || asked < this.onScreen) return;
    this.onScreen = asked;
    this.show(bmp, f, small);
  }

  /** Frames held in memory, ready to scrub, as [first, last] runs. */
  bufferedFrames(): [number, number][] {
    const src = this.scrub ? this.buffers[1] : this.buffers[0];
    const frames = this.scrub ?? this.full;
    return src ? frames.framesIn(src.held()) : [];
  }

  /** Called (a few times a second at most) while the buffer grows. */
  onBuffer(fn: () => void): () => void {
    this.bufferListeners.add(fn);
    return () => this.bufferListeners.delete(fn);
  }

  /** Show `frame` once it's decoded, without cancelling other work (the second version in compare). */
  follow(frame: number) {
    const f = this.clamp(frame);
    this.target = f;
    this.full.focus = f;
    this.buffers[0]?.focusAt(this.full.byteAt(f));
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
    const done = this.seek(this.target + delta);
    // Held arrow keys cross into the next GOP without waiting for it.
    this.full.prefetch(this.target, delta < 0 ? -1 : 1, 1);
    return done;
  }

  play(rate = this.state.rate || 1) {
    if (this.count <= 1) return;
    let start = this.state.frame;
    const loop = this.state.loop;
    if (rate > 0 && start >= (loop?.out ?? this.count - 1)) start = loop?.in ?? 0;
    if (rate < 0 && start <= (loop?.in ?? 0)) start = loop?.out ?? this.count - 1;
    this.f0 = start;
    this.t0 = performance.now();
    // Drag results still on their way are older than what plays now.
    this.onScreen = ++this.asked;
    this.dragging = false;
    this.emit({ playing: true, rate });
    this.restartAudio();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.tick);
  }

  /** Pause, and say which frame it stops on: the picture may take a moment to get there. */
  hold(): number {
    this.pause();
    return this.target;
  }

  pause() {
    if (!this.state.playing) return;
    cancelAnimationFrame(this.raf);
    this.stopAudio();
    const f = this.clamp(this.clockFrame());
    this.emit({ playing: false, waiting: false });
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
    this.audio?.setMuted(muted);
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
    // Over the network: while it waits for the picture or the sound, the clock stands still.
    const starting = rate > 0 && !!this.audio?.starting();
    if (this.state.waiting || (this.remote && !this.state.muted && starting && performance.now() < this.soundBy)) this.t0 = performance.now();
    else if (starting) this.soundLate = true;
    // Streamed sound can start late or drift: the picture follows it.
    let heard = rate > 0 ? this.audio?.position() : null;
    if (heard != null && this.soundLate) {
      this.soundLate = false;
      if (this.clockFrame() - heard * this.fps > this.fps * LATE_SECONDS && this.soundJoins++ < 3) {
        this.audio!.start(this.clockFrame() / this.fps, rate);
        heard = null;
      }
    }
    if (heard != null) {
      const now = performance.now();
      if (Math.abs(heard * this.fps - this.clockFrame(now)) > this.fps * 0.03) {
        this.f0 = heard * this.fps;
        this.t0 = now;
      }
    }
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
        this.onEnd?.();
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
    if (this.state.waiting && this.enough(target)) {
      this.emit({ waiting: false });
      this.restartAudio();
    }
    this.focusAt(target);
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
    else if (this.remote) {
      // Run dry: hold on the last picture instead of letting the clock run off without it.
      if (!this.state.waiting) {
        const f = Math.abs(target - this.state.frame) <= 24 ? this.state.frame : target;
        this.f0 = f;
        this.t0 = performance.now();
        this.stopAudio();
        this.emit({ frame: f, waiting: true });
      }
    } else if (this.state.frame !== target) this.emit({ frame: target });
    this.raf = requestAnimationFrame(this.tick);
  };

  /** Over the network: the frame is decoded, and the next moments of the copy are here too. */
  private enough(f: number): boolean {
    if (!this.full.peek(f)) return false;
    if (this.state.rate < 0) return true;
    const a = this.full.byteAt(f);
    const b = this.full.byteAt(Math.min(this.count - 1, f + Math.ceil(this.fps * this.state.rate * RESUME_SECONDS)));
    return !!this.buffers[0]?.held().some(([x, y]) => x <= a && y >= b);
  }

  private restartAudio() {
    this.soundBy = performance.now() + SOUND_WAIT_MS;
    this.soundLate = false;
    this.soundJoins = 0;
    if (!this.audio) return;
    if (!this.state.playing || this.state.rate <= 0 || this.state.waiting) this.audio.stop();
    else this.audio.start(this.clockFrame() / this.fps, this.state.rate);
  }

  private stopAudio() {
    this.audio?.stop();
  }

  /** Decoded full-size frame as a bitmap (exports, Locus, Limn cards). */
  async exactFrame(frame: number): Promise<ImageBitmap | null> {
    // A seek meanwhile drops work that hasn't started, so ask again.
    for (let tries = 0; tries < 3 && !this.dead; tries += 1) {
      const bmp = await this.full.frame(this.clamp(frame));
      if (bmp) return bmp;
    }
    return null;
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.notifyRaf);
    if (this.settle) clearTimeout(this.settle);
    this.buffers.forEach((b) => b.close());
    this.bufferListeners.clear();
    this.audio?.destroy();
    this.audio = null;
    this.full.close();
    this.scrub?.close();
    this.listeners.clear();
    this.onPicture = null;
  }
}

/** The scrub copy, if it matches the review copy frame for frame and this computer can decode it. */
async function openScrub(src: ByteSource, count: number, share: number): Promise<{ frames: FrameSource; bytes: Buffered } | null> {
  const bytes = isBuffered(src) ? src : src.remote ? remoteBuffer(src, "scrub", share) : buffered(src, SCRUB_BUFFER / share);
  try {
    const track = await demux(bytes);
    if (track.count === count && (await FrameSource.supported(track))) return { frames: new FrameSource(track, { maxFrames: 240 }), bytes };
  } catch {
    // an unreadable scrub copy: drag from the review copy
  }
  bytes.close();
  return null;
}
