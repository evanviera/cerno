// Where a proxy's bytes come from: the whole file in memory (short items, the
// client viewer), or pieces read on demand. A feature-length review copy is
// gigabytes, and the player only ever needs its index and one GOP at a time.

export interface ByteSource {
  readonly size: number;
  /** Up to `length` bytes from `offset` (fewer only at the end of the file). */
  read(offset: number, length: number): Promise<Uint8Array>;
}

export function memorySource(buffer: ArrayBuffer): ByteSource {
  const all = new Uint8Array(buffer);
  return { size: all.byteLength, read: async (offset, length) => all.subarray(offset, Math.min(all.byteLength, offset + length)) };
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
  return {
    size,
    async read(offset, length) {
      const end = Math.min(size, offset + length);
      const out = new Uint8Array(Math.max(0, end - offset));
      let at = offset;
      while (at < end) {
        const res = await fetch(url, { headers: { Range: `bytes=${at}-${end - 1}` } });
        if (res.status !== 206) throw new Error(`Couldn't read the review copy (${res.status}).`);
        const piece = new Uint8Array(await res.arrayBuffer());
        if (!piece.byteLength) throw new Error("The review copy ended early.");
        out.set(piece.subarray(0, end - at), at - offset);
        at += piece.byteLength;
      }
      return out;
    }
  };
}
