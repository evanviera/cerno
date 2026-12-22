import { buffered, type Buffered, type ByteSource } from "./bytes.js";
import { feedSound } from "./segments.js";

// The sound for one version. Short items decode their sound once into memory
// and start it sample-exact with the picture. Long ones (a feature's decoded
// sound would be gigabytes) stream it through a media element, and the
// picture follows the sound when the two drift apart. In a client's browser the
// element is fed from the link's sealed file as it plays ("feed").

export type AudioInput = { kind: "buffer"; data: ArrayBuffer } | { kind: "stream"; url: string } | { kind: "feed"; open: () => Promise<ByteSource | null> };

/** Items longer than this stream their sound. */
export const STREAM_AUDIO_SECONDS = 5 * 60;

export interface AudioOut {
  /** Play from `seconds` at `rate` (only forward rates make sound). */
  start(seconds: number, rate: number): void;
  stop(): void;
  /** Not playing, but it will be from about here: fetch what that takes. */
  cue(seconds: number): void;
  setMuted(muted: boolean): void;
  /** Where the sound is now, while it's really playing; null otherwise. */
  position(): number | null;
  /** Asked to play but not heard yet (it's still being fetched). */
  starting(): boolean;
  destroy(): void;
}

export async function makeAudio(input: AudioInput, muted: boolean): Promise<AudioOut | null> {
  try {
    return input.kind === "buffer" ? await BufferAudio.load(input.data, muted) : new StreamAudio(input, muted);
  } catch {
    return null;
  }
}

class BufferAudio implements AudioOut {
  private node: AudioBufferSourceNode | null = null;

  private constructor(
    private ctx: AudioContext,
    private buf: AudioBuffer,
    private gain: GainNode
  ) {}

  static async load(data: ArrayBuffer, muted: boolean): Promise<BufferAudio> {
    const ctx = new AudioContext();
    try {
      const buf = await ctx.decodeAudioData(data.slice(0));
      const gain = ctx.createGain();
      gain.connect(ctx.destination);
      gain.gain.value = muted ? 0 : 1;
      return new BufferAudio(ctx, buf, gain);
    } catch (e) {
      void ctx.close();
      throw e;
    }
  }

  start(seconds: number, rate: number) {
    this.stop();
    if (rate <= 0 || seconds >= this.buf.duration) return;
    void this.ctx.resume();
    const node = this.ctx.createBufferSource();
    node.buffer = this.buf;
    node.playbackRate.value = rate;
    node.connect(this.gain);
    node.start(0, Math.max(0, seconds));
    this.node = node;
  }

  stop() {
    try {
      this.node?.stop();
    } catch {
      // not started
    }
    this.node?.disconnect();
    this.node = null;
  }

  cue() {
    // all of it is in memory
  }

  setMuted(muted: boolean) {
    this.gain.gain.value = muted ? 0 : 1;
  }

  position() {
    return null; // started exactly with the picture; nothing to follow
  }

  starting() {
    return false;
  }

  destroy() {
    this.stop();
    void this.ctx.close();
  }
}

/** Sound kept in memory around the playhead: about ten minutes, and what's read ahead of it. */
const FEED_BUFFER = 12 << 20;
const FEED_REACH = 4 << 20;
/** A megabyte is some 40 s of sound; the first goes ahead of the picture's. */
const FEED_PACE = { seconds: 40, after: -20 };

class StreamAudio implements AudioOut {
  private el: HTMLAudioElement;
  private on = false;
  private url: string;
  private feed: { url: string; stop(): void; bytes: Promise<Buffered> } | null = null;

  constructor(input: Exclude<AudioInput, { kind: "buffer" }>, muted: boolean) {
    this.el = new Audio();
    this.el.preload = "auto";
    this.el.muted = muted;
    (this.el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    if (input.kind === "feed") {
      const bytes = input.open().then((src) => {
        if (!src) throw new Error("This version's sound isn't here.");
        return buffered(src, FEED_BUFFER, FEED_REACH, FEED_PACE);
      });
      this.feed = { ...feedSound(this.el, bytes), bytes };
    }
    this.url = this.feed?.url ?? (input as { url: string }).url;
    this.el.src = this.url;
  }

  start(seconds: number, rate: number) {
    if (rate <= 0) {
      this.stop();
      return;
    }
    // Already playing (a live session nudging the speed): change the rate
    // without a jump; the picture follows the sound anyway.
    const playing = this.on && !this.el.paused;
    this.on = true;
    this.el.playbackRate = rate;
    if (Math.abs(this.el.currentTime - seconds) > (playing ? 0.25 : 0.02)) this.el.currentTime = Math.max(0, seconds);
    void this.el.play().catch(() => (this.on = false));
  }

  stop() {
    this.on = false;
    this.el.pause();
  }

  cue(seconds: number) {
    if (!this.on && Math.abs(this.el.currentTime - seconds) > 1) this.el.currentTime = seconds;
  }

  setMuted(muted: boolean) {
    this.el.muted = muted;
  }

  position() {
    const el = this.el;
    return this.on && !el.paused && !el.seeking && el.readyState >= 3 ? el.currentTime : null;
  }

  starting() {
    return this.on && this.position() === null;
  }

  destroy() {
    this.stop();
    this.feed?.stop();
    void this.feed?.bytes.then((b) => b.close()).catch(() => {});
    this.el.removeAttribute("src");
    this.el.load();
    if (this.url.startsWith("blob:")) URL.revokeObjectURL(this.url);
  }
}
