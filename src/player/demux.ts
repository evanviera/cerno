import { createFile, DataStream, Endianness, MP4BoxBuffer } from "mp4box";

// Splits a proxy (an MP4 the proxy maker wrote with +faststart) into encoded
// frames for WebCodecs. Frames come back in presentation order with the index
// of the keyframe each one needs, so the decoder can start any frame from
// the right place. Proxies have no B-frames, but this copes if one does.

export interface EncodedFrame {
  data: Uint8Array;
  key: boolean;
  /** Position in decode order. */
  decodeIndex: number;
}

export interface VideoTrack {
  codec: string;
  width: number;
  height: number;
  /** avcC / hvcC box contents, for VideoDecoder.configure. */
  description?: Uint8Array;
  /** Frames in decode order (what the decoder must be fed). */
  decodeOrder: EncodedFrame[];
  /** For presentation index p: its position in decode order. */
  presentToDecode: number[];
  /** For decode position d: its presentation index. */
  decodeToPresent: number[];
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

export function demux(buffer: ArrayBuffer): Promise<VideoTrack> {
  return new Promise((resolve, reject) => {
    const file = createFile();
    file.onError = (_module: string, message: string) => reject(new Error(message));
    file.onReady = (info) => {
      const track = info.videoTracks[0];
      if (!track) {
        reject(new Error("No video in this file"));
        return;
      }
      const description = descriptionOf(file, track.id);
      const total = track.nb_samples;
      const samples: { data: Uint8Array; key: boolean; cts: number }[] = [];
      file.onSamples = (_id, _user, got) => {
        for (const s of got) samples.push({ data: s.data!, key: s.is_sync, cts: s.cts });
        if (samples.length >= total) {
          const decodeOrder = samples.map((s, i) => ({ data: s.data, key: s.key, decodeIndex: i }));
          const byCts = samples.map((s, i) => ({ cts: s.cts, i })).sort((a, b) => a.cts - b.cts);
          const presentToDecode = byCts.map((x) => x.i);
          const decodeToPresent = new Array<number>(samples.length);
          presentToDecode.forEach((d, p) => (decodeToPresent[d] = p));
          const seconds = track.duration / track.timescale;
          resolve({
            codec: track.codec,
            width: track.video?.width ?? track.track_width,
            height: track.video?.height ?? track.track_height,
            description,
            decodeOrder,
            presentToDecode,
            decodeToPresent,
            fps: seconds > 0 ? total / seconds : 24
          });
        }
      };
      file.setExtractionOptions(track.id, null, { nbSamples: total });
      file.start();
    };
    const buf = MP4BoxBuffer.fromArrayBuffer(buffer, 0);
    file.appendBuffer(buf);
    file.flush();
  });
}
