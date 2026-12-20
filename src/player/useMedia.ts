import { useEffect, useState } from "react";
import type { MediaMeta } from "../types";
import { Player } from "./player.js";

// Loads one version for viewing: a Player for movies and sequences, an image
// for stills. The loader hides where bytes come from (the folder through the
// native side, or a client link's sealed files in the browser viewer).

export interface MediaLoader {
  key: string;
  meta: MediaMeta;
  /** Proxy file bytes by name ("review.mp4", "scrub.mp4"). */
  bytes(file: string): Promise<ArrayBuffer | null>;
  /** URL for an image file ("still.jpg"). */
  imageUrl(file: string): Promise<string | null>;
  maxFrames?: number;
}

export interface LoadedMedia {
  key: string;
  player: Player | null;
  still: HTMLImageElement | null;
  width: number;
  height: number;
  loading: boolean;
  error: string | null;
}

const blank = (key: string): LoadedMedia => ({ key, player: null, still: null, width: 16, height: 9, loading: true, error: null });

export function useMedia(loader: MediaLoader | null): LoadedMedia {
  const [media, setMedia] = useState<LoadedMedia>(blank(""));
  const key = loader?.key ?? "";
  useEffect(() => {
    if (!loader) {
      setMedia({ ...blank(""), loading: false });
      return;
    }
    let dead = false;
    let player: Player | null = null;
    setMedia(blank(loader.key));
    void (async () => {
      const meta = loader.meta;
      if (meta.kind === "image") {
        const url = await loader.imageUrl("still.jpg");
        if (!url) throw new Error("The still isn't here yet.");
        const img = new Image();
        img.src = url;
        await img.decode();
        if (!dead) setMedia({ key: loader.key, player: null, still: img, width: img.naturalWidth, height: img.naturalHeight, loading: false, error: null });
        return;
      }
      const [review, scrub] = await Promise.all([loader.bytes("review.mp4"), loader.bytes("scrub.mp4")]);
      if (!review) throw new Error("The review copy isn't here yet. It may still be syncing.");
      player = await Player.load({ review, scrub, fps: meta.fps, frames: meta.frames, audio: meta.hasAudio }, { maxFrames: loader.maxFrames });
      if (dead) {
        player.destroy();
        return;
      }
      setMedia({ key: loader.key, player, still: null, width: player.width, height: player.height, loading: false, error: null });
    })().catch((e: unknown) => {
      if (!dead) setMedia({ ...blank(loader.key), loading: false, error: e instanceof Error ? e.message : String(e) });
    });
    return () => {
      dead = true;
      player?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return media;
}
