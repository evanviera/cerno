import { memorySource, type ByteSource } from "../player/bytes.js";
import { chunkAt, chunkOpener, openStream, SEAL_HEADER, SEALED_CHUNK, sealedLayout } from "./seal.js";

// A client link's sealed file, read a stretch at a time: each read fetches
// just the sealed chunks it covers (byte ranges from the review service),
// checks them and opens them. So a feature-length review copy starts playing
// in the browser at once, and is never held whole.

/** The first request brings the header and the first chunk: a short file, or the start of a long one's index. */
const FIRST = SEAL_HEADER + SEALED_CHUNK;
const TRIES = 5;

export class Gone extends Error {}

/** Sleep that ends early when the read is no longer wanted. */
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });

async function get(url: string, from: number, to: number, signal?: AbortSignal): Promise<{ res: Response; bytes: Uint8Array | null }> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      // Not through the browser's cache: it holds one request per file at a time, and the player keeps its own buffer.
      const res = await fetch(url, { headers: { range: `bytes=${from}-${to - 1}` }, cache: "no-store", signal });
      if (res.status === 410) throw new Gone("This link has expired.");
      if (res.status === 404) throw new Gone("This version isn't on the link any more.");
      if (res.status === 200) return { res, bytes: null };
      if (res.status !== 206) throw new Error(`The review service had a problem (${res.status}).`);
      return { res, bytes: new Uint8Array(await res.arrayBuffer()) };
    } catch (e) {
      if (e instanceof Gone || signal?.aborted || attempt >= TRIES - 1) throw e;
      await pause(500 * 2 ** attempt, signal);
    }
  }
}

export async function sealedSource(url: string, key: Uint8Array, name: string): Promise<ByteSource> {
  const first = await get(url, 0, FIRST);
  if (!first.bytes) {
    // No byte ranges here (an older service): take the whole file.
    const reader = first.res.body!.getReader();
    const whole = await openStream(async () => (await reader.read()).value ?? null, key, name);
    return memorySource(whole.buffer as ArrayBuffer);
  }
  const head = first.bytes;
  const layout = sealedLayout(head.subarray(0, SEAL_HEADER));
  const size = Number(/\/(\d+)$/.exec(first.res.headers.get("content-range") ?? "")?.[1] ?? layout.sealed);
  if (size !== layout.sealed) throw new Error("This file is incomplete.");
  const open = await chunkOpener(key, name, layout);
  const { chunk, chunks, total } = layout;

  /** The sealed bytes of chunks [a, b). */
  const sealed = async (a: number, b: number, signal?: AbortSignal) => {
    const from = chunkAt(layout, a);
    const to = chunkAt(layout, b);
    const { bytes } = await get(url, from, to, signal);
    if (bytes?.length !== to - from) throw new Error("The review copy ended early.");
    return bytes;
  };

  // Opening the first chunk now means a wrong key fails here, not while playing.
  const start = total ? await open(0, head.subarray(SEAL_HEADER, chunkAt(layout, 1))) : new Uint8Array(0);

  return {
    size: total,
    remote: true,
    inMemory: false,
    async read(offset, length, signal) {
      const end = Math.min(total, offset + length);
      if (end <= offset) return new Uint8Array(0);
      const a = Math.floor(offset / chunk);
      const b = Math.floor((end - 1) / chunk) + 1;
      if (b === 1) return start.subarray(offset, end);
      const from = Math.max(1, a); // the first chunk is here already
      const box = await sealed(from, b, signal);
      const base = chunkAt(layout, from);
      const plain = await Promise.all(Array.from({ length: b - from }, (_, k) => open(from + k, box.subarray(chunkAt(layout, from + k) - base, chunkAt(layout, from + k + 1) - base))));
      if (a === 0) plain.unshift(start);
      if (plain.length === 1) return plain[0].subarray(offset - a * chunk, end - a * chunk);
      const out = new Uint8Array(end - offset);
      plain.forEach((p, k) => {
        const at = (a + k) * chunk;
        const lo = Math.max(offset, at);
        const hi = Math.min(end, at + p.length);
        out.set(p.subarray(lo - at, hi - at), lo - offset);
      });
      return out;
    }
  };
}
