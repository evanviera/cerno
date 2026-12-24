import { Gone, sealedSource } from "../lib/sealedSource.js";
import { readEntries, type ZipEntry } from "../lib/unzip.js";
import { folderStore } from "./folder.js";
import { keepFolder, type KeptFolder } from "./kept.js";
import { chunksOf, StoreTrouble, transfer, type Store, type TransferHooks } from "./transfer.js";

// The download itself, off the page's thread. The file is built in the
// browser's private storage for this site, next to a small file that marks
// which pieces are in it, so a later visit carries on from there. A folder can
// go straight into one on the client's disk instead (folder.ts).

export interface Order {
  url: string;
  key: Uint8Array;
  /** The file's name on the service, which its pieces are sealed to. */
  name: string;
  size: number;
  /** The link's folder in the browser's storage. */
  dir: string;
  /** A folder's zip, to write out as the folder it is. */
  folder?: { id: string; kept: KeptFolder };
}

/** Not in TypeScript's DOM types: only workers have it. */
interface SyncFile {
  getSize(): number;
  read(b: Uint8Array, o: { at: number }): number;
  write(b: Uint8Array, o: { at: number }): number;
  truncate(n: number): void;
  flush(): void;
  close(): void;
}
type WithSync = FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncFile> };

export type Report = { t: "progress"; done: number } | { t: "waiting"; on: boolean } | { t: "done" } | { t: "stopped" } | { t: "error"; message: string; busy?: boolean };

const post = (r: Report) => postMessage(r);
/** Pausing, for a folder: files that aren't whole are let go of first. */
const stop = new AbortController();

function hooks(size: number): TransferHooks {
  let told = 0;
  return {
    progress(done) {
      const now = performance.now();
      if (now - told < 100 && done < size) return;
      told = now;
      post({ t: "progress", done });
    },
    waiting: (on) => post({ t: "waiting", on })
  };
}

/** What's in the folder, however long it takes to get a connection. */
async function entriesOf(o: Order): Promise<ZipEntry[]> {
  for (let n = 0; ; n += 1) {
    try {
      const entries = await readEntries(await sealedSource(o.url, o.key, o.name));
      if (n) post({ t: "waiting", on: false });
      return entries;
    } catch (e) {
      stop.signal.throwIfAborted();
      // A lost connection is a TypeError. Anything else won't get better.
      if (e instanceof Gone || !(e instanceof TypeError)) throw e;
      post({ t: "waiting", on: true });
      await new Promise<void>((r) => {
        setTimeout(r, Math.min(20_000, 1000 * 2 ** n));
        stop.signal.addEventListener("abort", () => r(), { once: true });
      });
      stop.signal.throwIfAborted();
    }
  }
}

async function runFolder(o: Order, { id, kept }: NonNullable<Order["folder"]>): Promise<void> {
  // One tab at a time writes into it.
  await navigator.locks.request(`cerno:${o.dir}/${o.name}`, { ifAvailable: true }, async (lock) => {
    if (!lock) return post({ t: "error", busy: true, message: "This folder is already downloading in another tab." });
    const entries = await entriesOf(o);
    let saving: Promise<unknown> | null = null;
    let again = false;
    const keep = async (): Promise<void> => {
      const bytes = entries.reduce((t, e, i) => t + (store.done[i] ? e.size : 0), 0);
      await keepFolder(id, o.name, { ...kept, done: store.done.slice(), bytes }).catch(() => {});
    };
    /** Note what's in place, one note at a time. A file that isn't noted is only downloaded again. */
    const note = () => {
      if (saving) return void (again = true);
      saving = keep().finally(() => {
        saving = null;
        if (again) {
          again = false;
          note();
        }
      });
    };
    const store = await folderStore(kept.top, entries, o.size, kept.done, note);
    try {
      await transfer(o.url, o.key, o.name, o.size, store, hooks(o.size), stop.signal);
    } finally {
      await store.drop();
      again = false;
      await saving;
      await keep();
    }
    post({ t: "done" });
  });
}

async function run(o: Order): Promise<void> {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(o.dir, { create: true });
  const handle = async (name: string) => ((await dir.getFileHandle(name, { create: true })) as WithSync).createSyncAccessHandle();
  let marks: SyncFile;
  try {
    marks = await handle(`${o.name}.here`);
  } catch (e) {
    if (!(e instanceof DOMException) || e.name !== "NoModificationAllowedError") throw e;
    post({ t: "error", busy: true, message: "This file is already downloading in another tab." });
    return;
  }
  let data: SyncFile | null = null;
  try {
    data = await handle(o.name);
    const have = new Uint8Array(chunksOf(o.size));
    if (marks.getSize() === have.length && data.getSize() === o.size) marks.read(have, { at: 0 });
    else {
      marks.truncate(0);
      try {
        data.truncate(o.size);
      } catch (e) {
        throw new StoreTrouble(e);
      }
    }
    const file = data;
    const store: Store = {
      have,
      write(at, bytes) {
        if (file.write(bytes, { at }) !== bytes.length) throw new Error("short write");
      },
      commit() {
        file.flush();
        marks.write(have, { at: 0 });
        marks.flush();
      }
    };
    await transfer(o.url, o.key, o.name, o.size, store, hooks(o.size), stop.signal);
  } finally {
    data?.close();
    marks.close();
  }
  post({ t: "done" });
}

onmessage = (e: MessageEvent<Order | "stop">) => {
  if (e.data === "stop") return stop.abort();
  const o = e.data;
  (o.folder ? runFolder(o, o.folder) : run(o)).catch((err: unknown) => post(stop.signal.aborted ? { t: "stopped" } : { t: "error", message: err instanceof Error ? err.message : String(err) }));
};
