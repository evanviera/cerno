import { describe, expect, it } from "vitest";
import { randomBytes } from "@noble/hashes/utils.js";
import { MAX_PARTS } from "../../service/core.js";
import { cantSend, partsOf } from "../../src/lib/delivery.js";
import { CHUNK, sealFile } from "../../src/lib/seal.js";
import { readEntries, safePath } from "../../src/lib/unzip.js";
import { zip } from "../../src/lib/zip.js";
import { memorySource } from "../../src/player/bytes.js";
import { folderStore, places, type OpenStage } from "../../src/viewer/folder.js";
import { StoreTrouble, transfer } from "../../src/viewer/transfer.js";

const bytesOf = (seed: number, n: number) => Uint8Array.from({ length: n }, (_, i) => Math.imul(i + seed, 2654435761) >>> 24);
const same = (a: Uint8Array | undefined, b: Uint8Array) => !!a && Buffer.compare(a, b) === 0;

/** A folder that keeps a file only once it's closed, like the browser's. */
class Dir {
  files = new Map<string, Uint8Array>();
  dirs = new Map<string, Dir>();
  full = false;
  async getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<Dir> {
    if (!this.dirs.has(name) && o?.create) this.dirs.set(name, new Dir());
    const d = this.dirs.get(name);
    if (!d) throw new DOMException("no", "NotFoundError");
    d.full ||= this.full;
    return d;
  }
  async getFileHandle(name: string, o?: { create?: boolean }) {
    if (!this.files.has(name) && o?.create) this.files.set(name, new Uint8Array(0));
    if (!this.files.has(name)) throw new DOMException("no", "NotFoundError");
    return {
      getFile: async () => ({ size: this.files.get(name)!.length }),
      createWritable: async () => {
        let held = new Uint8Array(0);
        return {
          write: async ({ position, data: blob }: { position: number; data: Uint8Array | Blob }) => {
            const data = blob instanceof Blob ? new Uint8Array(await blob.arrayBuffer()) : blob;
            await new Promise((r) => setTimeout(r));
            if (this.full) throw new DOMException("full", "QuotaExceededError");
            if (held.length < position + data.length) held = new Uint8Array(Buffer.concat([held, new Uint8Array(position + data.length - held.length)]));
            held.set(data, position);
          },
          close: async () => void this.files.set(name, held),
          abort: async () => {}
        };
      }
    };
  }
  /** Every file inside, by path. */
  all(at = ""): Record<string, Uint8Array> {
    return Object.assign(Object.fromEntries([...this.files].map(([n, b]) => [at + n, b])), ...[...this.dirs].map(([n, d]) => d.all(`${at + n}/`)));
  }
}
const handle = (d: Dir) => d as unknown as FileSystemDirectoryHandle;

const frames: [string, Uint8Array][] = [
  ["empty.txt", new Uint8Array(0)],
  // Over a part long, so its pieces come out of order.
  ["ref/long.mov", bytesOf(5, 40 * CHUNK + 77)],
  ...Array.from({ length: 30 }, (_, i): [string, Uint8Array] => [`beauty/sh010.${1001 + i}.exr`, bytesOf(i, 1_400_000 + i * 991)]),
  ...Array.from({ length: 200 }, (_, i): [string, Uint8Array] => [`small/${i}.txt`, bytesOf(i, 10 + i)])
];
const whole = zip(frames.map(([name, bytes]) => ({ name: `sh010/${name}`, bytes })));

describe("a delivered folder", () => {
  it("reads which files are in a zip and where", async () => {
    const got = await readEntries(memorySource(whole.buffer as ArrayBuffer));
    expect(got.map((e) => e.path)).toEqual(frames.map(([n]) => `sh010/${n}`));
    got.forEach((e, i) => expect(same(whole.subarray(e.from, e.to), frames[i][1])).toBe(true));
    await expect(readEntries(memorySource(whole.slice(0, -1).buffer as ArrayBuffer))).rejects.toThrow("can't be read");
  });

  it("reads a zip past 4 GB (zip64)", async () => {
    // Two files, 5 GB and 7 bytes, as src-tauri/src/bundle.rs lists them.
    const big = 5 * 1024 ** 3;
    const second = 30 + 3 + 9 + 20 + big;
    const listAt = second + 30 + 3 + 9 + 7;
    const list = Buffer.alloc(46 + 3 + 9 + 20 + (46 + 3 + 9 + 12));
    let p = 0;
    const entry = (name: string, size: number, start: number, more: bigint[]) => {
      const extra = 9 + 4 + more.length * 8;
      list.writeUInt32LE(0x02014b50, p);
      list.writeUInt32LE(size, p + 20);
      list.writeUInt32LE(size, p + 24);
      list.writeUInt16LE(3, p + 28);
      list.writeUInt16LE(extra, p + 30);
      list.writeUInt32LE(start, p + 42);
      list.write(name, p + 46);
      list.writeUInt16LE(0x5455, p + 49);
      list.writeUInt16LE(5, p + 51);
      list.writeUInt16LE(1, p + 58);
      list.writeUInt16LE(more.length * 8, p + 60);
      more.forEach((n, i) => list.writeBigUInt64LE(n, p + 62 + i * 8));
      p += 46 + 3 + extra;
    };
    entry("f/a", 0xffffffff, 0, [BigInt(big), BigInt(big)]);
    entry("f/b", 7, 0xffffffff, [BigInt(second)]);
    const end = Buffer.alloc(98);
    end.writeUInt32LE(0x06064b50, 0);
    end.writeBigUInt64LE(2n, 32);
    end.writeBigUInt64LE(BigInt(list.length), 40);
    end.writeBigUInt64LE(BigInt(listAt), 48);
    end.writeUInt32LE(0x07064b50, 56);
    end.writeUInt32LE(0x06054b50, 76);
    end.writeUInt32LE(0xffffffff, 92);
    const tail = Buffer.concat([list, end]);
    const got = await readEntries({ size: listAt + tail.length, read: async (at, n) => new Uint8Array(tail.subarray(at - listAt, at - listAt + n)) });
    expect(got).toEqual([
      { path: "f/a", size: big, from: second - big, to: second },
      { path: "f/b", size: 7, from: listAt - 7, to: listAt }
    ]);
  });

  it("makes names every computer takes, and never two the same", () => {
    expect(safePath("a/../b:c?/x. ")).toEqual(["a", "__", "b_c_", "x__"]);
    const e = (path: string) => ({ path, size: 1, from: 0, to: 1 });
    expect(places([e("f/A.exr"), e("f/a.exr"), e("f/b:1"), e("f/b?1"), e("f/s/A.exr")]).map((p) => p.join("/"))).toEqual(["A.exr", "a (2).exr", "b_1", "b_1 (2)", "s/A.exr"]);
  });

  describe("saved into a folder", () => {
    const key = randomBytes(32);
    const sealed = sealFile(whole, key, "data.0");
    const quiet = { progress() {}, waiting() {} };
    const serve = (count: { bytes: number }, then?: () => void) =>
      (async (_u: unknown, init: RequestInit) => {
        const [a, b] = /bytes=(\d+)-(\d+)/.exec((init.headers as Record<string, string>).range)!.slice(1).map(Number);
        count.bytes += b - a + 1;
        then?.();
        return new Response((await sealed).slice(a, b + 1), { status: 206 });
      }) as typeof fetch;

    it("puts every file in place, and later asks only for the ones that aren't", async () => {
      const entries = await readEntries(memorySource(whole.buffer as ArrayBuffer));
      const top = new Dir();
      const stop = new AbortController();
      let placed = 0;
      const first = await folderStore(handle(top), entries, whole.length, null, () => ++placed > 12 && stop.abort());
      await expect(transfer("u", key, "data.0", whole.length, first, quiet, stop.signal, { fetch: serve({ bytes: 0 }), lanes: 2 })).rejects.toThrow();
      await first.drop();
      const before = first.done.reduce((t, d) => t + d, 0);
      expect(before).toBeGreaterThan(12);
      expect(before).toBeLessThan(frames.length);

      // Someone deleted a finished one in between.
      const lost = entries.findIndex((e, i) => first.done[i] && e.path.includes("beauty"));
      top.dirs.get("beauty")!.files.delete(entries[lost].path.split("/").pop()!);
      const count = { bytes: 0 };
      const second = await folderStore(handle(top), entries, whole.length, first.done, () => {});
      expect(second.done[lost]).toBe(0);
      const had = entries.reduce((t, e, i) => t + (second.done[i] ? e.size : 0), 0);
      await transfer("u", key, "data.0", whole.length, second, quiet, new AbortController().signal, { fetch: serve(count) });
      expect(second.done.every(Boolean)).toBe(true);
      expect(count.bytes).toBeLessThan(whole.length - had + 40 * CHUNK);
      const got = top.all();
      expect(Object.keys(got)).toHaveLength(frames.length);
      for (const [name, bytes] of frames) expect(same(got[name], bytes), name).toBe(true);
    });

    it("carries on inside a big file after the page closes, and after a copy that failed", async () => {
      const entries = await readEntries(memorySource(whole.buffer as ArrayBuffer));
      const long = entries.findIndex((e) => e.path.endsWith("long.mov"));
      const top = new Dir();
      // Gathered in memory here; only what was committed is there next time.
      let kept: { data: Uint8Array; marks: Uint8Array } | null = null;
      const openStage: OpenStage = async (_i, size, chunks) => {
        const data = kept?.data.slice() ?? new Uint8Array(size);
        const marks = kept?.marks.slice() ?? new Uint8Array(chunks);
        let shut = false;
        return {
          marks,
          write: (at, b) => (expect(shut).toBe(false), data.set(b, at)),
          commit: () => (expect(shut).toBe(false), void (kept = { data: data.slice(), marks: marks.slice() })),
          whole: async () => ((shut = true), new Blob([data])),
          close: () => void (shut = true),
          remove: async () => void (kept = null)
        };
      };
      const stop = new AbortController();
      const make = (before: Uint8Array | null) => folderStore(handle(top), entries, whole.length, before, () => {}, openStage, 30 * CHUNK);
      const first = await make(null);
      await expect(transfer("u", key, "data.0", whole.length, first, { ...quiet, progress: (d) => d > 25 * CHUNK && stop.abort() }, stop.signal, { fetch: serve({ bytes: 0 }), lanes: 1 })).rejects.toThrow();
      await first.drop();
      expect(first.done[long]).toBe(0);
      expect(first.bytes()).toBeGreaterThan(20 * CHUNK);

      // All of it comes, but the disk is full when it's copied into place.
      const count = { bytes: 0 };
      const second = await make(first.done);
      expect(second.bytes()).toBe(first.bytes());
      top.full = true;
      const all = entries[long].to / CHUNK;
      await expect(transfer("u", key, "data.0", whole.length, second, quiet, new AbortController().signal, { fetch: serve(count), lanes: 1 })).rejects.toBeInstanceOf(StoreTrouble);
      await second.drop();
      expect(count.bytes).toBeLessThan((all + 40) * CHUNK - first.bytes());
      expect(kept!.marks.every(Boolean)).toBe(true);

      top.full = false;
      top.dirs.forEach((d) => (d.full = false));
      const third = await make(second.done);
      expect(third.done[long]).toBe(1);
      expect(kept).toBeNull();
      await transfer("u", key, "data.0", whole.length, third, quiet, new AbortController().signal, { fetch: serve(count) });
      const got = top.all();
      for (const [name, bytes] of frames) expect(same(got[name], bytes), name).toBe(true);
    });

    it("stops, and says which file, when the disk is full", async () => {
      const entries = await readEntries(memorySource(whole.buffer as ArrayBuffer));
      const top = new Dir();
      top.full = true;
      const store = await folderStore(handle(top), entries, whole.length, null, () => {});
      const e = await transfer("u", key, "data.0", whole.length, store, quiet, new AbortController().signal, { fetch: serve({ bytes: 0 }) }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(StoreTrouble);
      expect((e as Error).message).toMatch(/Couldn't save .+\. The disk may be full/);
    });
  });

  it("says why a folder can't be sent, and lets one fill a whole link", () => {
    const f = (over: object) => ({ id: "f", path: "/f", name: "sh010.zip", size: 5, mtime: 0, local: true, files: 3, ...over });
    expect(cantSend([f({ size: 0, files: 0 })], 100)).toBe("sh010 is empty.");
    expect(cantSend([f({})], 100)).toBeNull();
    expect(partsOf(20 * 1024 ** 3)).toBeLessThanOrEqual(MAX_PARTS);
  });
});
