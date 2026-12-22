import { afterEach, describe, expect, it, vi } from "vitest";
import { newKey, sealFile, contentKey } from "../../src/lib/seal.js";
import { sealedSource } from "../../src/lib/sealedSource.js";
import { clientMeta } from "../../src/components/useShares.js";
import { buffered, type ByteSource } from "../../src/player/bytes.js";
import { Downloads } from "../../src/player/downloads.js";
import { CopyPool } from "../../src/viewer/pool.js";
import { frameAt, initSegment, soundFragment, type SoundTrack } from "../../src/player/segments.js";
import type { MediaMeta } from "../../src/types.js";

const MB = 1 << 20;
const NAME = "0123456789abcdef.review.mp4";
const URL_ = "https://svc/file";

/** Pretend service: serves `sealed`, in ranges unless told not to, and counts what it sent. */
function serve(sealed: Uint8Array, opts: { ranges?: boolean; fail?: number } = {}) {
  const sent: [number, number][] = [];
  let fail = opts.fail ?? 0;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
    if (fail-- > 0) throw new TypeError("offline");
    const m = /bytes=(\d+)-(\d+)/.exec(new Headers(init.headers).get("range") ?? "");
    if (!m || opts.ranges === false) return new Response(sealed.slice(), { status: 200 });
    const from = Number(m[1]);
    const to = Math.min(sealed.length, Number(m[2]) + 1);
    sent.push([from, to]);
    return new Response(sealed.slice(from, to), { status: 206, headers: { "content-range": `bytes ${from}-${to - 1}/${sealed.length}` } });
  });
  return sent;
}

const plainFile = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + (i >> 11)) & 255);

afterEach(() => vi.unstubAllGlobals());

describe("reading a client link as it plays", () => {
  it("opens any stretch of a sealed file, fetching only the chunks it needs", async () => {
    const key = contentKey(newKey());
    const plain = plainFile(9 * MB + 321);
    const sent = serve(await sealFile(plain, key, NAME));
    const src = await sealedSource(URL_, key, NAME);
    expect([src.size, src.remote]).toEqual([plain.length, true]);
    expect(await src.read(0, 100)).toEqual(plain.subarray(0, 100));
    expect(sent).toHaveLength(1); // the first request had it
    const before = sent.length;
    expect(await src.read(5 * MB - 10, 20)).toEqual(plain.subarray(5 * MB - 10, 5 * MB + 10));
    expect(sent.length - before).toBe(1);
    expect(sent.at(-1)![1] - sent.at(-1)![0]).toBeLessThan(2 * MB + 100);
    expect(await src.read(9 * MB, 5 * MB)).toEqual(plain.subarray(9 * MB));
    expect(await src.read(plain.length, 10)).toHaveLength(0);
  });

  it("won't open changed bytes, another file's, or a wrong key", async () => {
    const key = contentKey(newKey());
    const sealed = await sealFile(plainFile(5 * MB), key, NAME);
    sealed[4 * MB + 500] ^= 1;
    serve(sealed);
    const src = await sealedSource(URL_, key, NAME);
    await expect(src.read(0, 10)).resolves.toHaveLength(10);
    await expect(src.read(4 * MB, 10)).rejects.toThrow();
    await expect(sealedSource(URL_, key, NAME.replace("review", "scrub"))).rejects.toThrow();
    await expect(sealedSource(URL_, contentKey(newKey()), NAME)).rejects.toThrow();
    // A file cut short on the service.
    serve(sealed.slice(0, 3 * MB));
    await expect(sealedSource(URL_, key, NAME)).rejects.toThrow("incomplete");
  });

  it("rides out a dropped request, and takes the whole file from a service without ranges", async () => {
    const key = contentKey(newKey());
    const plain = plainFile(3 * MB);
    const sealed = await sealFile(plain, key, NAME);
    serve(sealed, { fail: 1 });
    expect((await sealedSource(URL_, key, NAME)).size).toBe(plain.length);
    serve(sealed, { ranges: false });
    const src = await sealedSource(URL_, key, NAME);
    expect(src.inMemory).toBe(true);
    expect(await src.read(2 * MB, 50)).toEqual(plain.subarray(2 * MB, 2 * MB + 50));
  });

  it("keeps where the originals are to the team", () => {
    const meta = { id: "x", frames: 10, source: { name: "sh010_v001.mov", size: 5, path: "client A/secret/sh010_v001.mov", mtime: 9, hash: "ab" } } as unknown as MediaMeta;
    expect(clientMeta(meta).source).toEqual({ name: "sh010_v001.mov", size: 5 });
    expect(meta.source.path).toBeTruthy();
  });
});

/** A network file: slow, counts requests, and says when one was dropped. */
function network(size: number, ms = 4) {
  const stats = { reads: 0, dropped: 0, most: 0 };
  const src: ByteSource = {
    size,
    remote: true,
    read: (offset, length, signal) =>
      new Promise((resolve, reject) => {
        stats.reads += 1;
        stats.most = Math.max(stats.most, length);
        const t = setTimeout(() => resolve(new Uint8Array(Math.min(size, offset + length) - offset).fill(offset / MB)), ms);
        signal?.addEventListener("abort", () => (clearTimeout(t), (stats.dropped += 1), reject(signal.reason)));
      })
  };
  return { src, stats };
}
const held = (b: { held(): [number, number][] }) => b.held().reduce((n, [a, z]) => n + z - a, 0);
const until = async (test: () => boolean) => {
  const end = Date.now() + 4000;
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 3));
  }
};

describe("buffering over the network", () => {
  it("asks for a few chunks at a time, and drops what a jump made useless", async () => {
    const { src, stats } = network(200 * MB, 20);
    const b = buffered(src, 40 * MB, 12 * MB);
    await new Promise((r) => setTimeout(r, 5));
    b.focusAt(100 * MB);
    expect(stats.dropped).toBe(1); // the first chunk, on its way alone
    const got = await b.read(100 * MB + 5, 10);
    expect(got[0]).toBe(100);
    await until(() => held(b) >= 12 * MB);
    expect(stats.most).toBe(3 * MB);
    b.rest(true);
    const reads = stats.reads;
    b.focusAt(150 * MB);
    await new Promise((r) => setTimeout(r, 60));
    expect(stats.reads).toBe(reads);
    b.close();
  });

  it("keeps a closed player's copy for a while, so going back is quick", async () => {
    const pool = new CopyPool(10 * MB);
    const a = network(8 * MB);
    const b = network(8 * MB);
    const first = pool.open("a", a.src, "review");
    await until(() => held(first) === 8 * MB);
    const both = pool.open("a", a.src, "review"); // in use twice (compare): a buffer each
    both.close();
    first.close();
    const reads = a.stats.reads;
    const again = pool.open("a", a.src, "review");
    expect(held(again)).toBe(8 * MB);
    await again.read(MB, 10);
    expect(a.stats.reads).toBe(reads);
    again.close();
    const other = pool.open("b", b.src, "review");
    await until(() => held(other) === 8 * MB);
    other.close(); // 16 MB idle is over the limit: "a" goes
    const fresh = pool.open("a", a.src, "review");
    await fresh.read(0, 10);
    expect(a.stats.reads).toBeGreaterThan(reads);
  });
});

describe("sound in pieces", () => {
  const frames = 500;
  const t: SoundTrack = {
    codec: "mp4a.40.2",
    timescale: 48000,
    channels: 2,
    stsd: new Uint8Array(16),
    lead: 1024,
    offsets: Float64Array.from({ length: frames }, (_, i) => 1000 + i * 300),
    sizes: new Uint32Array(frames).fill(300),
    times: Float64Array.from({ length: frames + 1 }, (_, i) => i * 1024)
  };
  it("finds the frame for a time, past the encoder's lead-in", () => {
    expect(frameAt(t, 0)).toBe(1);
    expect(frameAt(t, 1024 / 48000)).toBe(2);
    expect(frameAt(t, 1e6)).toBe(frames - 1);
  });
  it("wraps frames so the sound data starts where the index says", () => {
    const media = new Uint8Array(600).fill(9);
    const f = soundFragment(t, 10, 12, media);
    const dv = new DataView(f.buffer);
    const moof = dv.getUint32(0);
    const trun = f.findIndex((_, i) => String.fromCharCode(...f.subarray(i, i + 4)) === "trun");
    expect(dv.getUint32(trun + 8)).toBe(2); // two frames
    expect(dv.getUint32(trun + 12)).toBe(moof + 8); // from the start of moof, past mdat's header
    expect(f.length).toBe(moof + 8 + 600);
    expect(f[moof + 8]).toBe(9);
    expect(new TextDecoder().decode(initSegment(t).subarray(4, 8))).toBe("ftyp");
  });
});

describe("sharing the connection", () => {
  it("lets what the viewer waits for go first, then the file that would run dry soonest", async () => {
    const line = new Downloads(1);
    const order: string[] = [];
    const now = await line.turn(() => 0);
    const take = (name: string, rank: () => number) => line.turn(rank).then((over) => (order.push(name), over()));
    let review = 30;
    const all = [take("scrub", () => 14), take("review", () => review), take("sound", () => -20)];
    let landed = () => {};
    line.first(new Promise<void>((r) => (landed = r)));
    review = 2; // the playhead moved on
    now();
    await new Promise((r) => setTimeout(r, 5));
    expect(order).toEqual([]);
    landed();
    await Promise.all(all);
    expect(order).toEqual(["sound", "review", "scrub"]);
  });
});
