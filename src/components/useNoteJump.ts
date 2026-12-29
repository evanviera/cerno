import { useEffect, useRef } from "react";
import type { Player } from "../player/player";
import type { MediaItem, Shot } from "../types";
import type { Note } from "../lib/state";
import { findMedia } from "../lib/shots.js";

/** Go to a note on whichever version it's on: that version opens, then its frame. */
export function useNoteJump({ player, item, shots, onPick, onHere }: { player: Player | null; item: MediaItem | null; shots: Shot[]; onPick: (shot: Shot, item: MediaItem, n: Note) => void; onHere: (n: Note) => void }) {
  const landing = useRef<Note | null>(null);
  const id = item?.id ?? null;
  useEffect(() => {
    const n = landing.current;
    if (!n) return;
    // Something else was opened meanwhile.
    if (n.media !== id) landing.current = null;
    else if (player) {
      landing.current = null;
      void player.seek(n.frame);
    }
  }, [player, id]);
  return (n: Note) => {
    if (n.media === id) return onHere(n);
    const hit = findMedia(shots, n.media);
    if (!hit) return;
    landing.current = n;
    onPick(hit.shot, hit.item, n);
  };
}
