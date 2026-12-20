import { useEffect, useRef } from "react";
import type { Command } from "../lib/keymap";
import { commandFor, isTyping } from "../lib/keymap.js";

/** Key presses -> commands (lib/keymap.ts). The handler gets the latest closure. */
export function useReviewKeys(run: (c: Command, e: KeyboardEvent) => boolean | void) {
  const ref = useRef(run);
  ref.current = run;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.defaultPrevented) return;
      if (document.querySelector(".dialog-backdrop")) return;
      const c = commandFor(e);
      if (!c) return;
      if (ref.current(c, e) !== false) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
