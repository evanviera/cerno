// The sound for one version. Short items decode their sound once into memory
// and start it sample-exact with the picture. Long ones (a feature's decoded
// sound would be gigabytes) stream it through a media element, and the
// picture follows the sound when the two drift apart.

export type AudioInput = { kind: "buffer"; data: ArrayBuffer } | { kind: "stream"; url: string };

/** Items longer than this stream their sound. */
export const STREAM_AUDIO_SECONDS = 5 * 60;

export interface AudioOut {
  /** Play from `seconds` at `rate` (only forward rates make sound). */
  start(seconds: number, rate: number): void;
  stop(): void;
  setMuted(muted: boolean): void;
  /** Where the sound is now, while it's really playing; null otherwise. */
  position(): number | null;
  destroy(): void;
}

export async function makeAudio(input: AudioInput, muted: boolean): Promise<AudioOut | null> {
  try {
    return input.kind === "buffer" ? await BufferAudio.load(input.data, muted) : new StreamAudio(input.url, muted);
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

  setMuted(muted: boolean) {
    this.gain.gain.value = muted ? 0 : 1;
  }

  position() {
    return null; // started exactly with the picture; nothing to follow
  }

  destroy() {
    this.stop();
    void this.ctx.close();
  }
}

class StreamAudio implements AudioOut {
  private el: HTMLAudioElement;
  private on = false;

  constructor(
    private url: string,
    muted: boolean
  ) {
    this.el = new Audio();
    this.el.preload = "auto";
    this.el.muted = muted;
    (this.el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    this.el.src = url;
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

  setMuted(muted: boolean) {
    this.el.muted = muted;
  }

  position() {
    const el = this.el;
    return this.on && !el.paused && !el.seeking && el.readyState >= 3 ? el.currentTime : null;
  }

  destroy() {
    this.stop();
    this.el.removeAttribute("src");
    this.el.load();
    if (this.url.startsWith("blob:")) URL.revokeObjectURL(this.url);
  }
}
