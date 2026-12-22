import { createFile, DataStream, Endianness, MP4BoxBuffer, type Movie } from "mp4box";
import type { ByteSource } from "./bytes";

// Long sound in a client's browser: audio.m4a is sealed, so a media element
// can't fetch it, and a feature's would be a long wait whole. This reads the
// file's index, then hands the element a few seconds at a time through Media
// Source Extensions, each wrapped as a fragment the browser understands.

export interface SoundTrack {
  codec: string;
  timescale: number;
  channels: number;
  /** The track's sample description box, as it is in the file. */
  stsd: Uint8Array;
  /** Track time where the sound really starts (the encoder's lead-in comes before it). */
  lead: number;
  /** For each frame of sound: its bytes in the file and when it plays (track time). `times` has one more: the end. */
  offsets: Float64Array;
  sizes: Uint32Array;
  times: Float64Array;
}

const u8 = (...n: number[]) => Uint8Array.from(n);
const u16 = (n: number) => u8((n >> 8) & 255, n & 255);
const u32 = (n: number) => u8((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const u64 = (n: number) => join(u32(Math.floor(n / 2 ** 32)), u32(n >>> 0));
const zeros = (n: number) => new Uint8Array(n);

function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const body = join(...parts);
  return join(u32(8 + body.length), ascii(type), body);
}
const full = (type: string, version: number, flags: number, ...parts: Uint8Array[]) => box(type, u32((version << 24) | flags), ...parts);

/** Read the sound's index (the file has it first: +faststart). */
export async function soundTrack(src: ByteSource): Promise<SoundTrack> {
  const file = createFile(false);
  let info: Movie | null = null;
  let failed: string | null = null;
  file.onError = (_m: string, message: string) => (failed = message);
  file.onReady = (i) => (info = i);
  let pos = 0;
  while (!info && !failed && pos < src.size) {
    const bytes = await src.read(pos, Math.min(1 << 20, src.size - pos));
    if (!bytes.byteLength) break;
    const end = pos + bytes.byteLength;
    const next = file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(bytes.slice().buffer, pos), end >= src.size);
    pos = typeof next === "number" && next > end ? next : end;
  }
  const movie = info as Movie | null;
  const track = movie?.audioTracks[0];
  if (failed || !track) throw new Error(failed ?? "No sound in this file");
  const samples = file.getTrackSamplesInfo(track.id) ?? [];
  const trak = file.getTrackById(track.id) as unknown as { edts?: { elst?: { entries: { media_time: number }[] } }; mdia: { minf: { stbl: { stsd: { write(s: DataStream): void } } } } };
  const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
  trak.mdia.minf.stbl.stsd.write(stream);
  const n = samples.length;
  const out: SoundTrack = {
    codec: track.codec,
    timescale: track.timescale,
    channels: track.audio?.channel_count ?? 2,
    stsd: new Uint8Array(stream.buffer as ArrayBuffer).slice(),
    lead: Math.max(0, trak.edts?.elst?.entries.find((e) => e.media_time >= 0)?.media_time ?? 0),
    offsets: new Float64Array(n),
    sizes: new Uint32Array(n),
    times: new Float64Array(n + 1)
  };
  samples.forEach((s, i) => {
    out.offsets[i] = s.offset;
    out.sizes[i] = s.size;
    out.times[i] = s.dts;
    out.times[i + 1] = s.dts + s.duration;
  });
  return out;
}

const MATRIX = join(u32(0x10000), zeros(12), u32(0x10000), zeros(12), u32(0x40000000));

/** The fragment stream's first piece: what the sound is, with no sound in it. */
export function initSegment(t: SoundTrack): Uint8Array {
  const empty = (type: string, n = 4) => full(type, 0, 0, zeros(n));
  const stbl = box("stbl", t.stsd, empty("stts"), empty("stsc"), empty("stsz", 8), empty("stco"));
  const minf = box("minf", full("smhd", 0, 0, zeros(4)), box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))), stbl);
  const mdia = box("mdia", full("mdhd", 0, 0, zeros(8), u32(t.timescale), u32(0), u16(0x55c4), u16(0)), full("hdlr", 0, 0, u32(0), ascii("soun"), zeros(12), ascii("Sound\0")), minf);
  const tkhd = full("tkhd", 0, 3, zeros(8), u32(1), u32(0), u32(0), zeros(8), u16(0), u16(0), u16(0x100), u16(0), MATRIX, zeros(8));
  const mvhd = full("mvhd", 0, 0, zeros(8), u32(t.timescale), u32(0), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2));
  const trex = full("trex", 0, 0, u32(1), u32(1), u32(0), u32(0), u32(0));
  return join(box("ftyp", ascii("iso5"), u32(512), ascii("iso5iso6mp41")), box("moov", mvhd, box("trak", tkhd, mdia), box("mvex", trex)));
}

/** Frames of sound [a, b) as one fragment. `media` is their bytes, back to back. */
export function soundFragment(t: SoundTrack, a: number, b: number, media: Uint8Array): Uint8Array {
  const rows = new Uint8Array((b - a) * 8);
  const dv = new DataView(rows.buffer);
  for (let i = a; i < b; i += 1) {
    dv.setUint32((i - a) * 8, t.times[i + 1] - t.times[i]);
    dv.setUint32((i - a) * 8 + 4, t.sizes[i]);
  }
  const moof = (dataAt: number) =>
    box("moof", full("mfhd", 0, 0, u32(a + 1)), box("traf", full("tfhd", 0, 0x20000, u32(1)), full("tfdt", 1, 0, u64(t.times[a])), full("trun", 0, 0x301, u32(b - a), u32(dataAt), rows)));
  return join(moof(moof(0).length + 8), box("mdat", media));
}

/** The frame of sound playing at `seconds`. */
export function frameAt(t: SoundTrack, seconds: number): number {
  const time = seconds * t.timescale + t.lead;
  let lo = 0;
  let hi = t.sizes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t.times[mid] <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Bytes of frames [a, b): one read where they sit together, as they do in audio.m4a. */
async function mediaOf(src: ByteSource, t: SoundTrack, a: number, b: number): Promise<Uint8Array> {
  const from = t.offsets[a];
  const to = t.offsets[b - 1] + t.sizes[b - 1];
  const all = await src.read(from, to - from);
  let size = 0;
  for (let i = a; i < b; i += 1) size += t.sizes[i];
  if (size === to - from) return all;
  const out = new Uint8Array(size);
  let at = 0;
  for (let i = a; i < b; i += 1) {
    out.set(all.subarray(t.offsets[i] - from, t.offsets[i] - from + t.sizes[i]), at);
    at += t.sizes[i];
  }
  return out;
}

type MediaSourceClass = typeof MediaSource;
const mediaSourceClass = (): MediaSourceClass | undefined => {
  const w = globalThis as unknown as { ManagedMediaSource?: MediaSourceClass; MediaSource?: MediaSourceClass };
  // Safari on a phone only has the managed kind.
  return w.MediaSource ?? w.ManagedMediaSource;
};

export function canStreamSound(): boolean {
  try {
    return !!mediaSourceClass()?.isTypeSupported('audio/mp4; codecs="mp4a.40.2"');
  } catch {
    return false;
  }
}

/** Seconds handed over at a time, kept ready ahead of the playhead, and kept behind it. */
const PIECE = 8;
const AHEAD = 30;
const BEHIND = 60;

/** Feed `el` the sound in `src` as it plays. Returns the url for it and a way to stop. */
export function feedSound(el: HTMLMediaElement, from: Promise<ByteSource>): { url: string; stop(): void } {
  const Source = mediaSourceClass()!;
  const media = new Source();
  const url = URL.createObjectURL(media);
  el.disableRemotePlayback = true;
  let dead = false;
  let wake: (() => void) | null = null;
  const nudge = () => wake?.();
  const events = ["seeking", "timeupdate", "play"];
  events.forEach((e) => el.addEventListener(e, nudge));

  const settled = (sb: SourceBuffer) =>
    new Promise<void>((resolve, reject) => {
      const done = () => (off(), resolve());
      const bad = () => (off(), reject(new Error("The browser couldn't play this sound.")));
      const off = () => (sb.removeEventListener("updateend", done), sb.removeEventListener("error", bad));
      sb.addEventListener("updateend", done);
      sb.addEventListener("error", bad);
    });
  const append = async (sb: SourceBuffer, bytes: Uint8Array) => {
    const done = settled(sb);
    sb.appendBuffer(bytes as BufferSource);
    await done;
  };
  const remove = async (sb: SourceBuffer, from: number, to: number) => {
    if (to <= from || !sb.buffered.length) return;
    const done = settled(sb);
    sb.remove(from, to);
    await done;
  };
  /** Where the sound held around `at` ends; `at` itself if there's none there. */
  const heldTo = (sb: SourceBuffer, at: number) => {
    for (let i = 0; i < sb.buffered.length; i += 1) if (sb.buffered.start(i) <= at + 0.05 && sb.buffered.end(i) > at) return sb.buffered.end(i);
    return at;
  };

  void (async () => {
    await new Promise<void>((r) => media.addEventListener("sourceopen", () => r(), { once: true }));
    const src = await from;
    const t = await soundTrack(src);
    if (dead) return;
    const sb = media.addSourceBuffer(`audio/mp4; codecs="${t.codec}"`);
    const end = (t.times[t.sizes.length] - t.lead) / t.timescale;
    media.duration = end;
    sb.timestampOffset = -t.lead / t.timescale;
    await append(sb, initSegment(t));
    while (!dead) {
      const now = el.currentTime;
      const held = heldTo(sb, now);
      if (held >= end - 0.05 || held - now >= AHEAD) {
        await new Promise<void>((r) => (wake = r));
        wake = null;
        continue;
      }
      // One frame early after a jump: a frame of AAC needs the one before it to sound right.
      const a = Math.max(0, frameAt(t, held + 0.001) - (held === now ? 1 : 0));
      const b = Math.min(t.sizes.length, frameAt(t, held + PIECE) + 1);
      const bytes = await mediaOf(src, t, a, b);
      if (dead) return;
      // They jumped while it was read: fetch for where they are instead.
      if (Math.abs(el.currentTime - now) > AHEAD) continue;
      try {
        await append(sb, soundFragment(t, a, b, bytes));
      } catch (e) {
        if (!(e instanceof DOMException && e.name === "QuotaExceededError")) throw e;
        await remove(sb, held + AHEAD, end);
      }
      await remove(sb, 0, el.currentTime - BEHIND);
    }
  })().catch((e: unknown) => {
    if (!dead) console.warn("sound", e);
  });

  return {
    url,
    stop() {
      dead = true;
      events.forEach((e) => el.removeEventListener(e, nudge));
      nudge();
    }
  };
}
