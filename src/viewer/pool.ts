import type { Buffered, ByteSource } from "../player/bytes.js";
import { remoteBuffer } from "../player/player.js";

// Copies this browser has downloaded, kept for a while after their player
// closes: flipping between two versions, or back to the last shot, doesn't
// fetch them again. The ones opened longest ago go first.

const KEEP = 256 << 20;

interface Kept {
  name: string;
  bytes: Buffered;
  busy: boolean;
}

const size = (b: Buffered) => b.held().reduce((t, [a, z]) => t + z - a, 0);

export class CopyPool {
  /** Oldest first. */
  private kept: Kept[] = [];

  constructor(private keep = KEEP) {}

  open(name: string, src: ByteSource, kind: "review" | "scrub"): Buffered {
    const i = this.kept.findIndex((k) => k.name === name && !k.busy);
    const found = i >= 0 ? this.kept.splice(i, 1)[0] : { name, bytes: remoteBuffer(src, kind), busy: false };
    found.busy = true;
    found.bytes.rest(false);
    this.kept.push(found);
    // The player's handle: closing it leaves the bytes here.
    const bytes = found.bytes;
    let open = true;
    const handle: Buffered = {
      size: bytes.size,
      remote: bytes.remote,
      inMemory: bytes.inMemory,
      read: (o, l, s) => bytes.read(o, l, s),
      held: () => (open ? bytes.held() : []),
      focusAt: (o) => open && bytes.focusAt(o),
      setReach: (n) => open && bytes.setReach(n),
      rest: (on) => open && bytes.rest(on),
      onChange: null,
      close: () => {
        if (!open) return;
        open = false;
        found.busy = false;
        bytes.onChange = null;
        bytes.rest(true);
        this.trim();
      }
    };
    bytes.onChange = () => handle.onChange?.();
    return handle;
  }

  private trim() {
    let idle = this.kept.filter((k) => !k.busy).reduce((t, k) => t + size(k.bytes), 0);
    for (const k of [...this.kept]) {
      if (idle <= this.keep) return;
      if (k.busy) continue;
      idle -= size(k.bytes);
      k.bytes.close();
      this.kept.splice(this.kept.indexOf(k), 1);
    }
  }
}
