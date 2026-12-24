import { safePath, type ZipEntry } from "../lib/unzip.js";
import { chunksOf, StoreTrouble, type Store } from "./transfer.js";

// A delivered folder, written straight into a folder on the client's disk:
// nothing to unzip, and no second copy. The browser puts each file in place
// once it's whole, so after a stop the finished files stay and the rest are
// asked for again.

interface Writer {
  write(o: { type: "write"; position: number; data: Uint8Array }): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

const CHUNK = 1 << 20;

export interface FolderStore extends Store {
  /** One byte per file: 1 when it's in place. */
  done: Uint8Array;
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

export async function folderStore(top: FileSystemDirectoryHandle, entries: ZipEntry[], size: number, before: Uint8Array | null, onPlaced: () => void): Promise<FolderStore> {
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

  const have = new Uint8Array(chunksOf(size)).fill(1);
  entries.forEach((e, i) => {
    if (!done[i]) have.fill(0, Math.floor(e.from / CHUNK), Math.ceil(e.to / CHUNK));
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
          let o = open.get(i);
          if (!o) open.set(i, (o = { writer: fileAt(i, true).then((h) => h.createWritable() as unknown as Promise<Writer>), left: e.size }));
          const w = await o.writer;
          const [a, b] = [Math.max(at, e.from), Math.min(end, e.to)];
          await w.write({ type: "write", position: a - e.from, data: bytes.subarray(a - at, b - at) });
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
    commit() {},
    async drop() {
      await Promise.all([...open.values()].map((o) => o.writer.then((w) => w.abort()).catch(() => {})));
      open.clear();
    }
  };
}
