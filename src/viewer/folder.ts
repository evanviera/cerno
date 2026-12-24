import { safePath, type ZipEntry } from "../lib/unzip.js";
import { chunksOf, StoreTrouble, type Store } from "./transfer.js";

// A delivered folder, written straight into a folder on the client's disk:
// nothing to unzip, and no second copy. The browser puts each file in place
// once it's whole, so after a stop the finished files stay and the rest are
// asked for again. A movie of a few GB in there would be a lot to ask for
// again, so big files are gathered in the browser's private storage first.

interface Writer {
  write(o: { type: "write"; position: number; data: Uint8Array | Blob }): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

const CHUNK = 1 << 20;
/** From this size, a file is gathered first. */
export const BIG = 256 << 20;

/** A big file on its way, kept between visits. */
export interface Stage {
  /** One byte per chunk of the zip that this file is in: 1 when its part of it is here. */
  marks: Uint8Array;
  write(at: number, bytes: Uint8Array): void;
  /** Make what was written, and then `marks`, safe on disk. */
  commit(): void;
  /** Done writing: the file as it is. */
  whole(): Promise<Blob>;
  close(): void;
  remove(): Promise<void>;
}
/** Null when there's no room to gather this file: then it goes straight in. */
export type OpenStage = (i: number, size: number, chunks: number) => Promise<Stage | null>;

export interface FolderStore extends Store {
  /** One byte per file: 1 when it's in place. */
  done: Uint8Array;
  /** Bytes that needn't be asked for again, as far as is known now. */
  bytes(): number;
  /** Let go of files that aren't whole. */
  drop(): Promise<void>;
}

/** Where each file goes inside the delivered folder. No two go to the same place, on a disk that ignores case too. */
export function places(entries: ZipEntry[]): string[][] {
  const taken = new Set<string>();
  return entries.map((e) => {
    const all = safePath(e.path);
    const path = all.length > 1 ? all.slice(1) : all;
    const name = path[path.length - 1];
    const dot = name.lastIndexOf(".");
    const cut = dot > 0 ? dot : name.length;
    for (let n = 2; taken.has(path.join("/").toLowerCase()); n += 1) path[path.length - 1] = `${name.slice(0, cut)} (${n})${name.slice(cut)}`;
    taken.add(path.join("/").toLowerCase());
    return path;
  });
}

export async function folderStore(top: FileSystemDirectoryHandle, entries: ZipEntry[], size: number, before: Uint8Array | null, onPlaced: () => void, openStage: OpenStage = async () => null, big = BIG): Promise<FolderStore> {
  const done = before?.length === entries.length ? before.slice() : new Uint8Array(entries.length);
  const where = places(entries);
  const dirs = new Map<string, Promise<FileSystemDirectoryHandle>>();
  const dirAt = (path: string[]): Promise<FileSystemDirectoryHandle> => {
    if (!path.length) return Promise.resolve(top);
    const key = path.join("/");
    let d = dirs.get(key);
    if (!d) dirs.set(key, (d = dirAt(path.slice(0, -1)).then((p) => p.getDirectoryHandle(path[path.length - 1], { create: true }))));
    return d;
  };
  const fileAt = async (i: number, create: boolean) => (await dirAt(where[i].slice(0, -1))).getFileHandle(where[i][where[i].length - 1], { create });
  const trouble = (i: number, e: unknown) => new StoreTrouble(e, `Couldn't save ${where[i].join("/")}. The disk may be full, or the folder was moved. What's finished so far stays.`);

  // Someone may have moved or deleted finished files since. The empty ones are made here: no bytes ever come for them.
  const look = async (i: number) => {
    if (done[i]) {
      const there = await fileAt(i, false).then((h) => h.getFile()).catch(() => null);
      if (there?.size !== entries[i].size) done[i] = 0;
    }
    if (!done[i] && !entries[i].size) {
      try {
        await fileAt(i, true);
      } catch (e) {
        throw trouble(i, e);
      }
      done[i] = 1;
    }
  };
  for (let at = 0; at < entries.length; at += 32) await Promise.all(Array.from({ length: Math.min(32, entries.length - at) }, (_, k) => look(at + k)));

  const span = (e: ZipEntry) => [Math.floor(e.from / CHUNK), Math.ceil(e.to / CHUNK)] as const;
  const stages = new Map<number, Stage>();
  /** A big file is all here: copy it to where it goes. */
  const settle = async (i: number, s: Stage) => {
    s.commit();
    // Nothing more comes for it. If the copy fails, it's still kept, whole, for next time.
    stages.delete(i);
    const file = await s.whole();
    const w = (await (await fileAt(i, true)).createWritable()) as unknown as Writer;
    try {
      await w.write({ type: "write", position: 0, data: file });
      await w.close();
    } catch (e) {
      await w.abort().catch(() => {});
      throw e;
    }
    done[i] = 1;
    onPlaced();
    await s.remove();
  };
  try {
    for (let i = 0; i < entries.length; i += 1) {
      if (done[i] || entries[i].size < big) continue;
      const [a, b] = span(entries[i]);
      const s = await openStage(i, entries[i].size, b - a);
      if (!s) continue;
      stages.set(i, s);
      // Stopped while it was being copied.
      if (s.marks.every(Boolean)) await settle(i, s).catch((e: unknown) => Promise.reject(trouble(i, e)));
    }
  } catch (e) {
    stages.forEach((s) => s.close());
    throw e;
  }

  const have = new Uint8Array(chunksOf(size)).fill(1);
  entries.forEach((e, i) => {
    if (done[i]) return;
    const [a, b] = span(e);
    const marks = stages.get(i)?.marks;
    for (let c = a; c < b; c += 1) if (!marks?.[c - a]) have[c] = 0;
  });

  const open = new Map<number, { writer: Promise<Writer>; left: number }>();
  /** The first file whose bytes end after `at`. */
  const firstAt = (at: number) => {
    let [a, b] = [0, entries.length];
    while (a < b) {
      const m = (a + b) >> 1;
      if (entries[m].to > at) b = m;
      else a = m + 1;
    }
    return a;
  };
  return {
    have,
    done,
    async write(at, bytes) {
      const end = at + bytes.length;
      for (let i = firstAt(at); i < entries.length && entries[i].from < end; i += 1) {
        const e = entries[i];
        if (done[i]) continue;
        try {
          const [a, b] = [Math.max(at, e.from), Math.min(end, e.to)];
          const part = bytes.subarray(a - at, b - at);
          const s = stages.get(i);
          if (s) {
            s.write(a - e.from, part);
            s.marks[Math.floor(at / CHUNK) - span(e)[0]] = 1;
            if (s.marks.every(Boolean)) await settle(i, s);
            continue;
          }
          let o = open.get(i);
          if (!o) open.set(i, (o = { writer: fileAt(i, true).then((h) => h.createWritable() as unknown as Promise<Writer>), left: e.size }));
          const w = await o.writer;
          await w.write({ type: "write", position: a - e.from, data: part });
          o.left -= b - a;
          if (o.left > 0) continue;
          await w.close();
          open.delete(i);
          done[i] = 1;
          onPlaced();
        } catch (err) {
          throw trouble(i, err);
        }
      }
    },
    commit() {
      if (!stages.size) return;
      stages.forEach((s) => s.commit());
      onPlaced();
    },
    bytes: () =>
      entries.reduce((t, e, i) => {
        if (done[i]) return t + e.size;
        const m = stages.get(i)?.marks;
        return t + (m ? Math.min(e.size, m.reduce((n, x) => n + x, 0) * CHUNK) : 0);
      }, 0),
    async drop() {
      stages.forEach((s) => s.close());
      await Promise.all([...open.values()].map((o) => o.writer.then((w) => w.abort()).catch(() => {})));
      open.clear();
    }
  };
}
