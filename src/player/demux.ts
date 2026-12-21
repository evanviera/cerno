import { createFile, DataStream, Endianness, MP4BoxBuffer, type Movie } from "mp4box";
import type { ByteSource } from "./bytes";

// Reads a proxy's index (an MP4 the proxy maker wrote with +faststart, so the
// index comes first) without its media data: where each frame's bytes are,
// which frames are keyframes, and their order. FrameSource reads a GOP's
// bytes when it decodes it, so a feature-length copy never sits in memory.
// Proxies have no B-frames, but this copes if one does.

export interface VideoTrack {
  codec: string;
  width: number;
  height: number;
  /** avcC / hvcC box contents, for VideoDecoder.configure. */
  description?: Uint8Array;
  source: ByteSource;
  count: number;
  /** In decode order: each frame's byte offset and size, and whether it's a keyframe. */
  offsets: Float64Array;
  sizes: Uint32Array;
  keys: Uint8Array;
  /** For presentation index p: its position in decode order. */
  presentToDecode: Int32Array;
  /** For decode position d: its presentation index. */
  decodeToPresent: Int32Array;
  /** Frame rate from the track (frames / duration), as a fallback for meta.json. */
  fps: number;
}

function descriptionOf(file: ReturnType<typeof createFile>, trackId: number): Uint8Array | undefined {
  const trak = file.getTrackById(trackId) as unknown as { mdia: { minf: { stbl: { stsd: { entries: Record<string, { write(s: DataStream): void } | undefined>[] } } } } };
  for (const entry of trak.mdia.minf.stbl.stsd.entries) {
    const box = entry.avcC ?? entry.hvcC ?? entry.vpcC ?? entry.av1C;
    if (box) {
      const stream = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
      box.write(stream);
      return new Uint8Array(stream.buffer as ArrayBuffer, 8); // skip the box header
    }
  }
  return undefined;
}

export async function demux(src: ByteSource): Promise<VideoTrack> {
  const file = createFile(false);
  let info: Movie | null = null;
  let failed: string | null = null;
  file.onError = (_module: string, message: string) => (failed = message);
  file.onReady = (i) => (info = i);
  let pos = 0;
  let step = 512 * 1024;
  while (!info && !failed && pos < src.size) {
    const bytes = await src.read(pos, Math.min(step, src.size - pos));
    if (!bytes.byteLength) break;
    const end = pos + bytes.byteLength;
    const next = file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(bytes.slice().buffer, pos), end >= src.size);
    // mp4box says where it wants to read next: past media data that comes before the index.
    pos = typeof next === "number" && next > end ? next : end;
    step = Math.min(step * 2, 8 * 1024 * 1024);
  }
  if (failed) throw new Error(failed);
  const movie = info as Movie | null;
  if (!movie) throw new Error("This review copy has no index. It may still be syncing.");
  const track = movie.videoTracks[0];
  if (!track) throw new Error("No video in this file");
  const samples = file.getTrackSamplesInfo(track.id) ?? [];
  const count = samples.length;
  const offsets = new Float64Array(count);
  const sizes = new Uint32Array(count);
  const keys = new Uint8Array(count);
  samples.forEach((s, i) => {
    offsets[i] = s.offset;
    sizes[i] = s.size;
    keys[i] = s.is_sync ? 1 : 0;
  });
  const order = Array.from(samples, (s, i) => ({ cts: s.cts, i })).sort((a, b) => a.cts - b.cts || a.i - b.i);
  const presentToDecode = Int32Array.from(order, (x) => x.i);
  const decodeToPresent = new Int32Array(count);
  presentToDecode.forEach((d, p) => (decodeToPresent[d] = p));
  const seconds = track.duration / track.timescale;
  return {
    codec: track.codec,
    width: track.video?.width ?? track.track_width,
    height: track.video?.height ?? track.track_height,
    description: descriptionOf(file, track.id),
    source: src,
    count,
    offsets,
    sizes,
    keys,
    presentToDecode,
    decodeToPresent,
    fps: seconds > 0 ? count / seconds : 24
  };
}
