// Where a proxy's bytes come from: the whole file in memory (short items, the
// client viewer), or pieces read on demand. A feature-length review copy is
// gigabytes, and the player only ever needs its index and one GOP at a time.

export interface ByteSource {
  readonly size: number;
  /** Up to `length` bytes from `offset` (fewer only at the end of the file). */
  read(offset: number, length: number): Promise<Uint8Array>;
  /** True when every byte is already in memory. */
  readonly inMemory?: boolean;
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
  /** Called, at most a few times a second, when more is held. */
  onChange: (() => void) | null;
  close(): void;
}

const CHUNK = 1 << 20;
/** Reads the buffer keeps going at once: a cloud drive answers each one slowly, so one at a time leaves it idle. */
const READERS = 2;

export function buffered(src: ByteSource, budget: number, reach = budget): Buffered {
  if (src.inMemory) {
    return { size: src.size, inMemory: true, read: (o, l) => src.read(o, l), held: () => [[0, src.size]], focusAt() {}, setReach() {}, onChange: null, close() {} };
  }
  const size = src.size;
  const count = Math.ceil(size / CHUNK);
  const limit = Math.max(4, Math.floor(budget / CHUNK));
  const chunksFor = (bytes: number) => Math.max(4, Math.min(limit, Math.floor(bytes / CHUNK)));
  let reachChunks = chunksFor(reach);
  const chunks = new Map<number, Uint8Array>();
  const loading = new Map<number, Promise<Uint8Array>>();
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

  const load = (i: number): Promise<Uint8Array> => {
    const have = chunks.get(i);
    if (have) return Promise.resolve(have);
    const running = loading.get(i);
    if (running) return running;
    const p = src
      .read(i * CHUNK, Math.min(CHUNK, size - i * CHUNK))
      .then((bytes) => {
        if (!closed) {
          chunks.set(i, bytes);
          evict();
          notify();
        }
        return bytes;
      })
      .finally(() => loading.delete(i));
    loading.set(i, p);
    return p;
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

  const fill = async () => {
    while (!closed) {
      let next = -1;
      for (const i of wanted(reachChunks)) {
        if (!chunks.has(i) && !loading.has(i)) {
          next = i;
          break;
        }
      }
      if (next < 0) {
        await new Promise<void>((r) => sleepers.push(r));
        continue;
      }
      try {
        await load(next);
      } catch {
        // A read that fails here is tried again when something asks for it.
        await new Promise((r) => setTimeout(r, 1000));
      }
      // Leave room for the viewer's own reads.
      await new Promise((r) => setTimeout(r, 0));
    }
  };

  const out: Buffered = {
    size,
    async read(offset, length) {
      const end = Math.min(size, offset + length);
      if (end <= offset) return new Uint8Array(0);
      const first = Math.floor(offset / CHUNK);
      const last = Math.floor((end - 1) / CHUNK);
      const parts = await Promise.all(Array.from({ length: last - first + 1 }, (_, k) => load(first + k)));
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
      wake();
    },
    setReach(bytes) {
      const n = chunksFor(bytes);
      if (n === reachChunks) return;
      reachChunks = n;
      wake();
    },
    onChange: null,
    close() {
      closed = true;
      chunks.clear();
      if (notifyTimer) clearTimeout(notifyTimer);
      wake();
    }
  };
  for (let k = 0; k < READERS; k += 1) void fill();
  return out;
}
