import type { ByteSource } from "../player/bytes";

// Saving a review copy from a client link: read, checked and unsealed a stretch
// at a time. Long ones go straight to a file the person picks, where the
// browser can do that; otherwise the browser keeps the pieces (on disk, once
// they're big) until the file is whole.

const PIECE = 8 << 20;
const STRAIGHT_TO_DISK = 512 << 20;

type Picker = (o: { suggestedName: string }) => Promise<{ createWritable(): Promise<{ write(b: BufferSource): Promise<void>; close(): Promise<void>; abort(): Promise<void> }> }>;

/** False if the person cancelled. */
export async function saveCopy(src: ByteSource, name: string, type: string, onProgress: (p: number) => void): Promise<boolean> {
  const pieces = async (take: (b: Uint8Array) => Promise<void> | void) => {
    for (let at = 0; at < src.size; at += PIECE) {
      await take(await src.read(at, PIECE));
      onProgress(Math.min(1, (at + PIECE) / src.size));
    }
  };
  const picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
  if (picker && src.size > STRAIGHT_TO_DISK) {
    let file;
    try {
      file = await picker.call(window, { suggestedName: name });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return false;
      throw e;
    }
    const out = await file.createWritable();
    try {
      await pieces((b) => out.write(b as BufferSource));
      await out.close();
    } catch (e) {
      await out.abort().catch(() => {});
      throw e;
    }
    return true;
  }
  const blobs: Blob[] = [];
  await pieces((b) => void blobs.push(new Blob([b as BlobPart])));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(blobs, { type }));
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return true;
}
