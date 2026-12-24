import { useEffect, useState } from "react";
import type { Backend } from "../ipc";

/** An item's waveform (wave.bin), once it's read. Null without an id or a waveform. */
export function useWave(backend: Backend, root: string, id: string | null): Uint8Array | null {
  const [wave, setWave] = useState<Uint8Array | null>(null);
  useEffect(() => {
    setWave(null);
    if (!id) return;
    let dead = false;
    void backend.readMedia(root, id, "wave.bin").then(
      (b) => !dead && b && setWave(new Uint8Array(b)),
      () => {}
    );
    return () => {
      dead = true;
    };
  }, [backend, root, id]);
  return wave;
}
