import { Downloads, type Pace } from "./downloads.js";

// Where a proxy's bytes come from: the whole file in memory (short items, the
// client viewer), or pieces read on demand. A feature-length review copy is
// gigabytes, and the player only ever needs its index and one GOP at a time.

export interface ByteSource {
  readonly size: number;
  /** Up to `length` bytes from `offset` (fewer only at the end of the file). */
  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array>;
  /** True when every byte is already in memory. */
  readonly inMemory?: boolean;
  /** True when every read crosses the network (a client link). */
  readonly remote?: boolean;
}

export function memorySource(buffer: ArrayBuffer): ByteSource {
  const all = new Uint8Array(buffer);
  return { size: all.byteLength, inMemory: true, read: async (offset, length) => all.subarray(offset, Math.min(all.byteLength, offset + length)) };
}

const totalOf = (res: Response) => Number(/\/(\d+)\s*$/.exec(res.headers.get("Content-Range") ?? "")?.[1] ?? NaN);

/**
 * A file served with byte ranges (the app's cmedia:// protocol). The server
 * may answer a big range with less, so reads ask again for the rest. Null if
 * the file isn't there.
 */
export async function rangeSource(url: string): Promise<ByteSource | null> {
  const head = await fetch(url, { headers: { Range: "bytes=0-0" } }).catch(() => null);
  if (!head?.ok) return null;
  // No ranges here: the whole file came back.
  if (head.status === 200) return memorySource(await head.arrayBuffer());
  const size = totalOf(head);
  if (!Number.isFinite(size)) return memorySource(await (await fetch(url)).arrayBuffer());
  const piece = async (from: number, to: number) => {
    const res = await fetch(url, { headers: { Range: `bytes=${from}-${to - 1}` } });
    if (res.status !== 206) throw new Error(`Couldn't read the review copy (${res.status}).`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!bytes.byteLength) throw new Error("The review copy ended early.");
    return bytes;
  };
  return {
    size,
    async read(offset, length) {
      const end = Math.min(size, offset + length);
      if (end <= offset) return new Uint8Array(0);
      // Usually one answer covers it all: keep it as it came, without a copy.
      const first = await piece(offset, end);
      if (first.byteLength >= end - offset) return first.byteLength === end - offset ? first : first.subarray(0, end - offset);
      const out = new Uint8Array(end - offset);
      out.set(first, 0);
      let at = offset + first.byteLength;
      while (at < end) {
        const more = await piece(at, end);
        out.set(more.subarray(0, end - at), at - offset);
        at += more.byteLength;
      }
      return out;
    }
  };
}

/**
 * A source that keeps what it read in memory, and quietly reads more of the
 * file around where the viewer is (the buffer the timeline shows), so
 * scrubbing and stepping never wait on the disk or on a cloud drive. Holds
 * at most `budget` bytes, in chunks; the chunks farthest from the focus go
 * first. Reads ahead of time only within `reach` of the focus (the whole
 * budget unless told otherwise); what it read stays until evicted.
 */
export interface Buffered extends ByteSource {
  /** Byte ranges held now, sorted and merged. */
  held(): [number, number][];
  /** Where the viewer is (a byte offset); filling continues around it. */
  focusAt(offset: number): void;
  /** How far around the focus to read ahead of time (bytes); what was read stays held up to the budget. */
  setReach(bytes: number): void;
  /** Stop reading ahead (nobody's watching), or go on. What's held stays. */
  rest(on: boolean): void;
  /** Called, at most a few times a second, when more is held. */
  onChange: (() => void) | null;
  close(): void;
}

const CHUNK = 1 << 20;
/** Reads the buffer keeps going at once: a cloud drive answers each one slowly, so one at a time leaves it idle. */
const READERS = 2;
/** Chunks asked for at once over the network, where each request costs a round trip. */
const REMOTE_RUN = 3;
/** Every file on the page shares the connection. */
const downloads = new Downloads(READERS);

/** One request on its way, for one or more chunks in a row. */
interface Run {
  first: number;
  count: number;
  stop: AbortController;
  /** Someone is waiting for it (not just reading ahead). */
  asked: boolean;
}

export const isBuffered = (src: ByteSource): src is Buffered => "held" in src;

export function buffered(src: ByteSource, budget: number, reach = budget, pace: Pace = { seconds: 1, after: 0 }): Buffered {
  if (src.inMemory) {
    return { size: src.size, inMemory: true, read: (o, l) => src.read(o, l), held: () => [[0, src.size]], focusAt() {}, setReach() {}, rest() {}, onChange: null, close() {} };
  }
  const size = src.size;
  const count = Math.ceil(size / CHUNK);
  const limit = Math.max(4, Math.floor(budget / CHUNK));
  const chunksFor = (bytes: number) => Math.max(4, Math.min(limit, Math.floor(bytes / CHUNK)));
  let reachChunks = chunksFor(reach);
  const chunks = new Map<number, Uint8Array>();
  const loading = new Map<number, { bytes: Promise<Uint8Array>; run: Run }>();
  const mostAtOnce = src.remote ? REMOTE_RUN : 1;
  let resting = false;
  let focus = 0;
  let closed = false;
  let sleepers: (() => void)[] = [];
  const wake = () => {
    const all = sleepers;
    sleepers = [];
    all.forEach((r) => r());
  };
  let notifyAt = 0;
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;

  const notify = () => {
    if (notifyTimer) return;
    const wait = Math.max(0, notifyAt - performance.now());
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      notifyAt = performance.now() + 250;
      if (!closed) out.onChange?.();
    }, wait);
  };

  // Chunks the focus doesn't want go first (farthest first), then the least wanted.
  const evict = () => {
    if (chunks.size <= limit) return;
    const rank = new Map<number, number>();
    let r = 0;
    for (const i of wanted()) rank.set(i, r++);
    const cost = (i: number) => rank.get(i) ?? limit + Math.abs(i - focus);
    const order = [...chunks.keys()].sort((a, b) => cost(b) - cost(a));
    for (const i of order.slice(0, chunks.size - limit)) chunks.delete(i);
  };

  /** Read `count` chunks from `first` in one request. */
  const start = (first: number, count: number): Run => {
    const run: Run = { first, count, stop: new AbortController(), asked: false };
    const whole = src.read(first * CHUNK, Math.min(count * CHUNK, size - first * CHUNK), run.stop.signal);
    for (let i = first; i < first + count; i += 1) {
      const at = (i - first) * CHUNK;
      const mine = {
        run,
        bytes: whole
          .then((all) => {
            const bytes = count === 1 ? all : all.slice(at, at + CHUNK);
            if (!closed) {
              chunks.set(i, bytes);
              evict();
              notify();
            }
            return bytes;
          })
          .finally(() => {
            if (loading.get(i) === mine) loading.delete(i);
            if (src.remote) wake();
          })
      };
      mine.bytes.catch(() => {}); // whoever asked hears about it; reading ahead tries again
      loading.set(i, mine);
    }
    return run;
  };

  /** Chunks [first, last], reading what isn't here or on its way. */
  const load = (first: number, last: number): Promise<Uint8Array>[] => {
    for (let i = first; i <= last; i += 1) {
      const on = loading.get(i);
      if (on) on.run.asked = true;
      if (on || chunks.has(i)) continue;
      let n = 1;
      while (n < mostAtOnce && i + n <= last && !chunks.has(i + n) && !loading.has(i + n)) n += 1;
      start(i, n).asked = true;
      if (src.remote) downloads.first(loading.get(i)!.bytes);
    }
    return Array.from({ length: last - first + 1 }, (_, k) => {
      const have = chunks.get(first + k);
      return have ? Promise.resolve(have) : loading.get(first + k)!.bytes;
    });
  };

  /** Over the network, a request for somewhere the viewer has left would hold up the ones they wait for. */
  const dropStale = () => {
    if (!src.remote || !loading.size) return;
    const want = new Set(resting ? [] : wanted(reachChunks));
    for (const run of new Set([...loading.values()].map((l) => l.run))) {
      const useful = run.asked || Array.from({ length: run.count }, (_, k) => run.first + k).some((i) => want.has(i));
      if (!useful) run.stop.abort();
    }
  };

  // The chunks to hold for the current focus (`n` of them), nearest first: twice as many ahead as behind.
  const wanted = function* (n = limit): Generator<number> {
    const ahead = Math.min(count, Math.ceil((n * 2) / 3));
    const behind = Math.min(count, n - ahead);
    for (let k = 0; k < Math.max(ahead, behind * 2); k += 1) {
      if (k < ahead && focus + k < count) yield focus + k;
      if (k % 2 === 1 && (k + 1) / 2 <= behind && focus - (k + 1) / 2 >= 0) yield focus - (k + 1) / 2;
    }
  };

  /** Over the network, what the viewer waits for comes alone; reading ahead goes on once it's here. */
  const makeWay = () => !!src.remote && loading.size > 0 && !chunks.has(focus);

  /** How many chunks to ask for from `i`: one after a jump, more as the run grows, so the first is here soonest. */
  const runFrom = (i: number) => {
    let n = 1;
    while (n < mostAtOnce && chunks.has(i - n)) n += 1;
    return n;
  };

  /** The next chunk to read ahead, or -1. */
  const nextWanted = () => {
    if (resting || makeWay()) return -1;
    for (const i of wanted(reachChunks)) if (!chunks.has(i) && !loading.has(i)) return i;
    return -1;
  };
  const rank = () => pace.after + Math.abs(Math.max(focus, nextWanted()) - focus) * pace.seconds;

  const fill = async () => {
    while (!closed) {
      if (nextWanted() < 0) {
        await new Promise<void>((r) => sleepers.push(r));
        continue;
      }
      const over = src.remote ? await downloads.turn(rank) : null;
      // Waiting for the turn, the viewer may have moved.
      const next = closed ? -1 : nextWanted();
      if (next < 0) {
        over?.();
        continue;
      }
      let n = 1;
      const most = runFrom(next);
      if (most > 1) {
        const near = new Set(wanted(reachChunks));
        while (n < most && near.has(next + n) && !chunks.has(next + n) && !loading.has(next + n)) n += 1;
      }
      const run = start(next, n);
      try {
        await loading.get(next)!.bytes;
      } catch {
        // A read that fails here is tried again when something asks for it.
        if (!run.stop.signal.aborted) await new Promise((r) => setTimeout(r, 1000));
      } finally {
        over?.();
      }
      // Leave room for the viewer's own reads.
      await new Promise((r) => setTimeout(r, 0));
    }
  };

  const out: Buffered = {
    size,
    remote: src.remote,
    async read(offset, length) {
      const end = Math.min(size, offset + length);
      if (end <= offset) return new Uint8Array(0);
      const first = Math.floor(offset / CHUNK);
      const last = Math.floor((end - 1) / CHUNK);
      const parts = await Promise.all(load(first, last));
      if (parts.length === 1) return parts[0].subarray(offset - first * CHUNK, end - first * CHUNK);
      const bytes = new Uint8Array(end - offset);
      parts.forEach((part, k) => {
        const base = (first + k) * CHUNK;
        const from = Math.max(offset, base);
        const to = Math.min(end, base + part.byteLength);
        bytes.set(part.subarray(from - base, to - base), from - offset);
      });
      return bytes;
    },
    held() {
      const ranges: [number, number][] = [];
      for (const i of [...chunks.keys()].sort((a, b) => a - b)) {
        const a = i * CHUNK;
        const b = Math.min(size, a + CHUNK);
        const prev = ranges[ranges.length - 1];
        if (prev && prev[1] === a) prev[1] = b;
        else ranges.push([a, b]);
      }
      return ranges;
    },
    focusAt(offset) {
      const i = Math.max(0, Math.min(count - 1, Math.floor(offset / CHUNK)));
      if (i === focus) return;
      focus = i;
      dropStale();
      wake();
    },
    setReach(bytes) {
      const n = chunksFor(bytes);
      if (n === reachChunks) return;
      reachChunks = n;
      wake();
    },
    rest(on) {
      resting = on;
      dropStale();
      if (!on) wake();
    },
    onChange: null,
    close() {
      closed = true;
      for (const l of loading.values()) l.run.stop.abort();
      chunks.clear();
      if (notifyTimer) clearTimeout(notifyTimer);
      wake();
    }
  };
  for (let k = 0; k < READERS; k += 1) void fill();
  return out;
}
