import type { Command } from "../lib/keymap";
import type { Player } from "../player/player";

// The keyboard's playback commands, shared by the desktop app and the client
// viewer. Returns false for commands that aren't about playback.

export function runPlayback(c: Command, p: Player | null, frame: number, jRate: { current: number }): boolean {
  switch (c) {
    case "play":
      p?.toggle();
      return true;
    case "forward":
      jRate.current = p?.state.playing && p.state.rate > 0 ? Math.min(8, p.state.rate * 2) : 1;
      p?.play(jRate.current);
      return true;
    case "reverse":
      jRate.current = p?.state.playing && p.state.rate < 0 ? Math.max(-8, p.state.rate * 2) : -1;
      p?.play(jRate.current);
      return true;
    case "stop":
      p?.pause();
      return true;
    case "speedHalf":
    case "speed1":
    case "speed2":
      p?.setRate({ speedHalf: 0.5, speed1: 1, speed2: 2 }[c]);
      return true;
    case "prevFrame":
      void p?.step(-1);
      return true;
    case "nextFrame":
      void p?.step(1);
      return true;
    case "back10":
      void p?.step(-10);
      return true;
    case "ahead10":
      void p?.step(10);
      return true;
    case "start":
      void p?.seek(0);
      return true;
    case "end":
      void p?.seek((p?.count ?? 1) - 1);
      return true;
    case "markIn":
      p?.setLoop({ in: frame, out: p.state.loop?.out ?? p.count - 1 });
      return true;
    case "markOut":
      p?.setLoop({ in: p.state.loop?.in ?? 0, out: frame });
      return true;
    case "clearLoop":
      p?.setLoop(null);
      return true;
    case "toggleLoop":
      p?.setLooping(!p.state.looping);
      return true;
  }
  return false;
}
