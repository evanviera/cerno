import { useEffect, useState } from "react";
import type { MediaMeta } from "../types";
import { STREAM_AUDIO_SECONDS, type AudioInput } from "./audio.js";
import { canStreamSound } from "./segments.js";
import { memorySource, type ByteSource } from "./bytes.js";
import { Player } from "./player.js";

// Loads one version for viewing: a Player for movies and sequences, an image
// for stills. The loader hides where bytes come from (the folder through the
// native side, or a client link's sealed files in the browser viewer).

export interface MediaLoader {
  key: string;
  meta: MediaMeta;
  /** Proxy file bytes by name ("review.mp4", "scrub.mp4"), whole. */
  bytes(file: string): Promise<ArrayBuffer | null>;
  /** The file read in pieces as needed, where the loader can (the app's folder). */
  source?(file: string): Promise<ByteSource | null>;
  /** A URL a media element can stream from, where the loader has one. */
  streamUrl?(file: string): string | null;
  /** URL for an image file ("still.jpg"). */
  imageUrl(file: string): Promise<string | null>;
  maxFrames?: number;
  /** A second copy on screen (compare): smaller buffers. */
  lean?: boolean;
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
      const open = async (file: string): Promise<ByteSource | null> => {
        if (loader.source) return loader.source(file);
        const buf = await loader.bytes(file);
        return buf ? memorySource(buf) : null;
      };
      const review = await open("review.mp4");
      if (!review) throw new Error("The review copy isn't here yet. It may still be syncing.");
      // From a link, the scrub copy comes once there's a picture (below), so the two don't share the connection.
      const scrub = review.remote || meta.scrub === false ? null : await open("scrub.mp4");
      player = await Player.load({ review, scrub, fps: meta.fps, frames: meta.frames, audio: meta.hasAudio ? await audioFor(loader, review) : null }, { maxFrames: loader.maxFrames, lean: loader.lean });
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
  // An item opened before its scrub copy was made: use it once meta.json says it's there.
  const wantScrub = !!loader && loader.meta.kind !== "image" && loader.meta.scrub !== false;
  useEffect(() => {
    const player = media.key === key ? media.player : null;
    if (!player || !loader || !wantScrub || player.hasScrub) return;
    let dead = false;
    void (async () => {
      const src = loader.source ? await loader.source("scrub.mp4") : await loader.bytes("scrub.mp4").then((b) => (b ? memorySource(b) : null));
      if (src && !dead) await player.attachScrub(src);
    })().catch(() => {});
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media.player, wantScrub]);
  // On the render where the item changes, the effect hasn't run yet: show it
  // as loading rather than the last item's player (keys would step that one).
  return media.key === key ? media : { ...blank(key), loading: !!loader };
}

/**
 * Where the sound comes from. Copies made since 0.1.1 have it on its own
 * (audio.m4a); older ones, and links made before 0.4, only inside review.mp4. Short
 * items decode it once; long ones stream it through a media element, which a
 * client's browser feeds from the sealed file as it plays.
 */
async function audioFor(loader: MediaLoader, review: ByteSource): Promise<AudioInput | null> {
  const meta = loader.meta;
  const seconds = (meta.frames * meta.fps[1]) / meta.fps[0];
  const url = loader.streamUrl?.(meta.audio ?? "review.mp4") ?? null;
  if (seconds > STREAM_AUDIO_SECONDS && url) return { kind: "stream", url };
  if (seconds > STREAM_AUDIO_SECONDS && meta.audio && loader.source && canStreamSound()) {
    const { source } = loader;
    const file = meta.audio;
    return { kind: "feed", open: () => source(file) };
  }
  const own = meta.audio ? await loader.bytes(meta.audio) : null;
  if (seconds > STREAM_AUDIO_SECONDS) {
    const bytes = own ?? (await review.read(0, review.size));
    return { kind: "stream", url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: own ? "audio/mp4" : "video/mp4" })) };
  }
  return { kind: "buffer", data: own ?? (await review.read(0, review.size)).slice().buffer };
}

/** The frames a player holds in memory, ready to scrub (the timeline's buffer). */
export function useBuffered(player: Player | null): [number, number][] {
  const [ranges, setRanges] = useState<[number, number][]>([]);
  useEffect(() => {
    if (!player) {
      setRanges([]);
      return;
    }
    const update = () => setRanges(player.bufferedFrames());
    update();
    return player.onBuffer(update);
  }, [player]);
  return ranges;
}
