import { useEffect, useRef } from "react";
import type { Player } from "../player/player";
import type { MediaItem, Shot } from "../types";
import type { Hit } from "../lib/lists";

// Playing the list through: at the end of one item the next one plays, in the
// order of the open review list, or of every file.

interface Options {
  player: Player | null;
  shot: Shot | null;
  item: MediaItem | null;
  order: Hit[];
  ready: (id: string) => boolean;
  on: boolean;
  setOn: (on: boolean) => void;
  onPick: (h: Hit) => void;
  flash: (t: string) => void;
}

export function usePlayThrough({ player, shot, item, order, ready, on, setOn, onPick, flash }: Options) {
  /** The item about to open plays as soon as it can. */
  const autoPlay = useRef(false);
  const playHit = (h: Hit) => {
    autoPlay.current = true;
    onPick(h);
  };
  const playable = () => order.filter((h) => ready(h.item.id));
  /** Where the item on screen is; an older version counts as its file. */
  const placeOf = (all: Hit[]) => {
    const at = all.findIndex((h) => h.item === item);
    return at < 0 ? all.findIndex((h) => h.shot === shot) : at;
  };
  const now = useRef({ on, next: () => {} });
  now.current = {
    on,
    next: () => {
      const all = playable();
      const next = all[placeOf(all) + 1];
      if (next && placeOf(all) >= 0) playHit(next);
    }
  };

  useEffect(() => {
    if (!player) return;
    if (now.current.on) player.setLooping(false);
    player.onEnd = () => now.current.on && now.current.next();
    if (autoPlay.current) {
      autoPlay.current = false;
      player.play();
    }
    return () => {
      player.onEnd = null;
    };
  }, [player]);

  /** From what's on screen, or the first that's ready. */
  const start = (fromTop: boolean) => {
    const all = playable();
    if (!all.length) return flash("Nothing here is ready to play yet.");
    setOn(true);
    flash("Playing the list through");
    if (!player || placeOf(all) < 0 || (fromTop && all[0].item !== item)) return playHit(all[0]);
    player.setLooping(false);
    const play = () => player.play(Math.abs(player.state.rate) || 1);
    if (fromTop) void player.seek(0).then(play);
    else play();
  };
  const toggle = () => {
    if (!on) return start(false);
    setOn(false);
    player?.setLooping(true);
    flash("Looping this one");
  };
  return { toggle, playFromTop: () => start(true) };
}
