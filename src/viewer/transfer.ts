import { chunkAt, chunkOpener, Pending, SEAL_HEADER, sealedLayout, type SealedLayout } from "../lib/seal.js";
import { PART_CHUNKS } from "../lib/delivery.js";

// Downloading one sealed file of a delivery, so that nothing short of the link
// ending stops it. It comes in parts, several at once. Each chunk (1 MB) is
// checked, opened, written where it belongs and marked as here, so after a
// lost connection, a sleeping laptop or a closed tab only what's missing is
// asked for again. transferWorker.ts runs it over the browser's own storage.

export interface Store {
  /** One byte per chunk: 1 when it's here. Kept with the file. */
  have: Uint8Array;
  write(at: number, bytes: Uint8Array): void | Promise<void>;
  /** Make what was written, and then `have`, safe on disk. */
  commit(): void | Promise<void>;
}

export interface TransferHooks {
  /** Plain bytes here so far. */
  progress(done: number): void;
  /** No connection for now, or there is again. */
  waiting(on: boolean): void;
}

/** The link is over, or never had this. No use trying again. */
export class LinkGone extends Error {}

export interface Knobs {
  lanes: number;
  /** Give up on a request that has been silent this long (ms), and ask again. */
  silent: number;
  pause(n: number): number;
  fetch: typeof fetch;
}

const KNOBS: Knobs = { lanes: 4, silent: 30_000, pause: (n) => Math.min(20_000, 1000 * 2 ** n), fetch: (...a) => fetch(...a) };
const COMMIT_EVERY = 16;
/** A chunk that keeps arriving wrong isn't the connection's fault. */
const BAD_TRIES = 4;

export const chunksOf = (size: number, chunk = 1 << 20) => Math.max(1, Math.ceil(size / chunk));

/** How many of a file's bytes are here, going by its marks. */
export function bytesHere(have: Uint8Array, size: number, chunk = 1 << 20): number {
  let n = 0;
  for (let i = 0; i < have.length; i += 1) if (have[i]) n += Math.min(chunk, size - i * chunk);
  return n;
}

export async function transfer(url: string, key: Uint8Array, name: string, size: number, store: Store, hooks: TransferHooks, signal: AbortSignal, knobs: Partial<Knobs> = {}): Promise<void> {
  const k = { ...KNOBS, ...knobs };
  const all = new AbortController();
  signal.addEventListener("abort", () => all.abort(signal.reason), { once: true });
  // Waiting only when nothing is moving: one lane asking again while others go on isn't worth a word.
  let stuck = 0;
  let going = 1;
  let said = false;
  const tell = () => {
    const now = stuck > 0 && stuck >= going;
    if (now !== said) hooks.waiting((said = now));
  };

  /** Read a stretch of the sealed file, handing over bytes as they come. Throws when the connection drops or goes quiet. */
  const read = async (from: number, to: number, take: (b: Uint8Array) => Promise<void>) => {
    const ask = new AbortController();
    const stop = () => ask.abort(all.signal.reason);
    all.signal.addEventListener("abort", stop, { once: true });
    // Only while we wait for the network, not while a slow disk takes what came.
    let quiet: ReturnType<typeof setTimeout> | undefined;
    // Giving up mustn't depend on the browser ending the read for us.
    const over = new Promise<never>((_, no) => ask.signal.addEventListener("abort", () => no(ask.signal.reason)));
    over.catch(() => {});
    const listen = () => (quiet = setTimeout(() => ask.abort(), k.silent));
    try {
      listen();
      const res = await Promise.race([k.fetch(url, { headers: { range: `bytes=${from}-${to - 1}` }, cache: "no-store", signal: ask.signal }), over]);
      if (res.status === 410) throw new LinkGone("This link has expired.");
      if (res.status === 404) throw new LinkGone("This link was taken down.");
      if (res.status !== 206 || !res.body) throw new Error(`The service had a problem (${res.status}).`);
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await Promise.race([reader.read(), over]);
        clearTimeout(quiet);
        if (done) break;
        await take(value);
        listen();
      }
    } finally {
      clearTimeout(quiet);
      all.signal.removeEventListener("abort", stop);
      ask.abort(); // whatever is still on its way
    }
  };

  /** Try `f` until it's through, waiting longer each time it gets nowhere. */
  const persist = async (f: () => Promise<boolean>, moved: () => number) => {
    let mine = false;
    for (let n = 0; ; n += 1) {
      all.signal.throwIfAborted();
      const before = moved();
      let ok = false;
      try {
        ok = await f();
      } catch (e) {
        if (all.signal.aborted) throw all.signal.reason;
        if (e instanceof LinkGone || e instanceof Damaged || e instanceof StoreTrouble) throw e;
      }
      if (ok || moved() > before) {
        if (mine) {
          mine = false;
          stuck -= 1;
          tell();
        }
        if (ok) return;
        // It got somewhere before it dropped: ask for the rest at once.
        n = -1;
        continue;
      }
      if (!mine) {
        mine = true;
        stuck += 1;
        tell();
      }
      await new Promise<void>((r) => {
        const go = () => (clearTimeout(t), globalThis.removeEventListener?.("online", go), all.signal.removeEventListener("abort", go), r());
        const t = setTimeout(go, k.pause(n));
        globalThis.addEventListener?.("online", go);
        all.signal.addEventListener("abort", go);
      });
    }
  };

  let layout: SealedLayout | null = null;
  await persist(async () => {
    const head = new Pending();
    await read(0, SEAL_HEADER, async (b) => head.push(b));
    if (head.length < SEAL_HEADER) return false;
    layout = sealedLayout(head.take(SEAL_HEADER));
    return true;
  }, () => 0);
  const l = layout!;
  if (l.total !== size || l.chunks !== store.have.length) throw new Damaged("This file isn't the one the link describes. Ask for it to be sent again.");
  const open = await chunkOpener(key, name, l);

  let done = bytesHere(store.have, size, l.chunk);
  hooks.progress(done);
  let fresh = 0;
  let count = 0;
  const parts = Array.from({ length: Math.ceil(l.chunks / PART_CHUNKS) }, (_, i) => i).filter((p) => store.have.subarray(p * PART_CHUNKS, (p + 1) * PART_CHUNKS).includes(0));

  const part = async (p: number) => {
    const end = Math.min(l.chunks, (p + 1) * PART_CHUNKS);
    const next = () => {
      const at = store.have.subarray(p * PART_CHUNKS, end).indexOf(0);
      return at < 0 ? end : p * PART_CHUNKS + at;
    };
    let bad = 0;
    await persist(async () => {
      const inbox = new Pending();
      let i = next();
      if (i >= end) return true;
      await read(chunkAt(l, i), chunkAt(l, end), async (b) => {
        inbox.push(b);
        while (i < end && inbox.length >= chunkAt(l, i + 1) - chunkAt(l, i)) {
          const sealed = inbox.take(chunkAt(l, i + 1) - chunkAt(l, i));
          let plain: Uint8Array;
          try {
            plain = await open(i, sealed);
          } catch {
            if (++bad >= BAD_TRIES) throw new Damaged("Part of this file is damaged. Ask for it to be sent again.");
            throw new Error("A piece arrived wrong.");
          }
          all.signal.throwIfAborted();
          try {
            await store.write(i * l.chunk, plain);
            store.have[i] = 1;
            if (++fresh >= COMMIT_EVERY) {
              fresh = 0;
              await store.commit();
            }
          } catch (e) {
            throw e instanceof StoreTrouble ? e : new StoreTrouble(e);
          }
          count += 1;
          done += plain.length;
          hooks.progress(done);
          i += 1;
        }
      });
      return next() >= end;
    }, () => count);
  };

  const lane = async () => {
    for (let p = parts.shift(); p !== undefined; p = parts.shift()) await part(p);
    going -= 1;
    tell();
  };
  going = k.lanes;
  try {
    await Promise.all(Array.from({ length: k.lanes }, lane));
  } catch (e) {
    all.abort(e);
    throw e;
  } finally {
    try {
      await store.commit();
    } catch {
      // the pieces not marked are asked for again next time
    }
  }
}

/** Not what was sent. */
export class Damaged extends Error {}

/** The browser couldn't keep a piece: nearly always a full disk. */
export class StoreTrouble extends Error {
  constructor(
    readonly why: unknown,
    message = "Your browser ran out of room to keep the download. Free up some space, then carry on: what's here so far stays."
  ) {
    super(message);
  }
}
