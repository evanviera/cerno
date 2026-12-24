import { chunksOf, StoreTrouble, transfer, type Store } from "./transfer.js";

// The download itself, off the page's thread. The file is built in the
// browser's private storage for this site, next to a small file that marks
// which pieces are in it, so a later visit carries on from there.

export interface Order {
  url: string;
  key: Uint8Array;
  /** The file's name on the service, which its pieces are sealed to. */
  name: string;
  size: number;
  /** The link's folder in the browser's storage. */
  dir: string;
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

export type Report = { t: "progress"; done: number } | { t: "waiting"; on: boolean } | { t: "done" } | { t: "error"; message: string; busy?: boolean };

const post = (r: Report) => postMessage(r);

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
    let told = 0;
    await transfer(
      o.url,
      o.key,
      o.name,
      o.size,
      store,
      {
        progress(done) {
          const now = performance.now();
          if (now - told < 100 && done < o.size) return;
          told = now;
          post({ t: "progress", done });
        },
        waiting: (on) => post({ t: "waiting", on })
      },
      new AbortController().signal
    );
  } finally {
    data?.close();
    marks.close();
  }
  post({ t: "done" });
}

onmessage = (e: MessageEvent<Order>) => {
  run(e.data).catch((err: unknown) => post({ t: "error", message: err instanceof Error ? err.message : String(err) }));
};
