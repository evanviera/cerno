// What this browser keeps for deliveries: files on their way, in its private
// storage for this site. They go once they've been saved (or the link ends),
// so a 4 GB master doesn't stay on the client's disk twice.

const KEPT = "cerno:kept";
/** The browser copies a saved file to Downloads in its own time, and doesn't say when it's done. */
const SETTLE = 10 * 60_000;

type Kept = Record<string, { expires: number; saved?: Record<string, number>; files: number; told?: boolean }>;

const load = (): Kept => {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Kept;
  } catch {
    return {};
  }
};
const save = (k: Kept) => {
  try {
    localStorage.setItem(KEPT, JSON.stringify(k));
  } catch {
    // a private window with no room: tidying waits for the browser
  }
};

export const dirOf = (id: string) => `delivery-${id}`;

const root = () => navigator.storage.getDirectory();

export function remember(id: string, expires: number, files: number) {
  const k = load();
  k[id] = { ...k[id], expires, files };
  save(k);
}

/** File `name` was saved. True the first time every file of the link has been. */
export function markSaved(id: string, name: string): boolean {
  const k = load();
  if (!k[id]) return false;
  k[id].saved = { ...k[id].saved, [name]: Date.now() };
  const all = Object.keys(k[id].saved!).length >= k[id].files && !k[id].told;
  if (all) k[id].told = true;
  save(k);
  return all;
}

export const wasSaved = (id: string, name: string) => !!load()[id]?.saved?.[name];

/** How many bytes of a file are here from last time (0 to its size). */
export async function hereAlready(id: string, name: string): Promise<{ marks: Uint8Array } | null> {
  try {
    const dir = await (await root()).getDirectoryHandle(dirOf(id));
    const f = await (await dir.getFileHandle(`${name}.here`)).getFile();
    return { marks: new Uint8Array(await f.arrayBuffer()) };
  } catch {
    return null;
  }
}

export async function keptFile(id: string, name: string): Promise<File> {
  const dir = await (await root()).getDirectoryHandle(dirOf(id));
  return (await dir.getFileHandle(name)).getFile();
}

export async function dropFile(id: string, name: string): Promise<void> {
  try {
    const dir = await (await root()).getDirectoryHandle(dirOf(id));
    await dir.removeEntry(`${name}.here`);
    await dir.removeEntry(name);
  } catch {
    // not there, or another tab has it open
  }
}

/** A folder being saved straight to the client's disk: where, and which files are in place. Kept in IndexedDB, which can hold a folder's handle. */
export interface KeptFolder {
  top: FileSystemDirectoryHandle;
  /** One byte per file, once it's known how many there are. */
  done: Uint8Array | null;
  /** Bytes in place. */
  bytes: number;
  expires: number;
}

async function folders<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open("cerno-deliveries", 1);
    r.onupgradeneeded = () => void r.result.createObjectStore("folders");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  try {
    return await new Promise<T>((ok, no) => {
      const t = db.transaction("folders", mode);
      const r = f(t.objectStore("folders"));
      t.oncomplete = () => ok(r.result);
      t.onabort = t.onerror = () => no(t.error);
    });
  } finally {
    db.close();
  }
}
const folderKey = (id: string, name: string) => `${id}/${name}`;
export const keptFolder = (id: string, name: string): Promise<KeptFolder | null> => folders<KeptFolder | undefined>("readonly", (s) => s.get(folderKey(id, name)) as IDBRequest<KeptFolder | undefined>).then((f) => f ?? null, () => null);
export const keepFolder = (id: string, name: string, f: KeptFolder) => folders("readwrite", (s) => s.put(f, folderKey(id, name)));
export const forgetFolder = (id: string, name: string) => folders("readwrite", (s) => s.delete(folderKey(id, name)) as IDBRequest<undefined>).catch(() => undefined);

/** Clear away saved files and links that ended. */
export async function tidy(now = Date.now()): Promise<void> {
  const k = load();
  for (const [id, d] of Object.entries(k)) {
    if (d.expires <= now) {
      try {
        await (await root()).removeEntry(dirOf(id), { recursive: true });
      } catch {
        // nothing there
      }
      await folders("readwrite", (s) => s.delete(IDBKeyRange.bound(`${id}/`, `${id}/~`)) as IDBRequest<undefined>).catch(() => {});
      delete k[id];
      continue;
    }
    for (const [name, at] of Object.entries(d.saved ?? {})) if (now - at > SETTLE) await dropFile(id, name);
  }
  save(k);
}

/** Room for a file in the browser's storage, or null if the browser won't say. */
export async function room(): Promise<number | null> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    return quota === undefined ? null : quota - (usage ?? 0);
  } catch {
    return null;
  }
}
