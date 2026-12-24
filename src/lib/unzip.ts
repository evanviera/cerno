import type { ByteSource } from "../player/bytes";

// Reads what's in a delivered folder's zip (src-tauri/src/bundle.rs makes it):
// which files, and where each one's bytes are, so the client's page can write
// them into a folder without unpacking anything.

export interface ZipEntry {
  /** With the folder's own name first: "sh010_comp/beauty/sh010.1001.exr". */
  path: string;
  size: number;
  /** Where its bytes are in the zip: [from, to). They're stored as they are. */
  from: number;
  to: number;
}

const bad = () => new Error("This folder can't be read. Download it as a zip instead.");

export async function readEntries(src: Pick<ByteSource, "size" | "read">): Promise<ZipEntry[]> {
  // The end record, and just before it the two zip64 ones a big zip has. Ours have no comment after them.
  const tail = await src.read(Math.max(0, src.size - 98), 98);
  const t = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const e = tail.length - 22;
  if (e < 0 || t.getUint32(e, true) !== 0x06054b50) throw bad();
  let count = t.getUint16(e + 10, true);
  let length = t.getUint32(e + 12, true);
  let at = t.getUint32(e + 16, true);
  if (e >= 76 && t.getUint32(e - 20, true) === 0x07064b50) {
    if (t.getUint32(0, true) !== 0x06064b50) throw bad();
    count = Number(t.getBigUint64(32, true));
    length = Number(t.getBigUint64(40, true));
    at = Number(t.getBigUint64(48, true));
  }
  if (at + length > src.size) throw bad();

  const list = await src.read(at, length);
  const v = new DataView(list.buffer, list.byteOffset, list.byteLength);
  const found: { path: string; size: number; start: number }[] = [];
  let p = 0;
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > length || v.getUint32(p, true) !== 0x02014b50 || v.getUint16(p + 10, true) !== 0) throw bad();
    let size = v.getUint32(p + 24, true);
    let start = v.getUint32(p + 42, true);
    const name = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const path = new TextDecoder().decode(list.subarray(p + 46, p + 46 + name));
    const end = p + 46 + name + extra;
    for (let x = p + 46 + name; x + 4 <= end; x += 4 + v.getUint16(x + 2, true)) {
      if (v.getUint16(x, true) !== 1) continue;
      // Only the ones that didn't fit, in this order: size, stored size, place.
      let q = x + 4;
      if (size === 0xffffffff) {
        size = Number(v.getBigUint64(q, true));
        q += 16;
      }
      if (start === 0xffffffff) start = Number(v.getBigUint64(q, true));
    }
    found.push({ path, size, start });
    p = end + v.getUint16(p + 32, true);
  }
  // Each file's bytes run up to the next one's record.
  return found.map((f, i) => {
    const to = found[i + 1]?.start ?? at;
    if (to - f.size < f.start) throw bad();
    return { path: f.path, size: f.size, from: to - f.size, to };
  });
}

/** A path's folders and file name, safe to make on any computer. */
export function safePath(path: string): string[] {
  const parts = path
    .split("/")
    // eslint-disable-next-line no-control-regex
    .map((s) => s.replace(/[\\:*?"<>|\u0000-\u001f\u007f]/g, "_").replace(/[. ]+$/, (m) => "_".repeat(m.length)))
    .filter(Boolean);
  return parts.length ? parts : ["file"];
}
