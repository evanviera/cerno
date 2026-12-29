import { useSyncExternalStore } from "react";

/** One column: a phone either way, or an upright tablet. The same as in styles/client-small.css. */
const SMALL = "(max-width: 760px), (max-width: 1100px) and (orientation: portrait), (max-height: 500px)";

export function useSmall(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const m = matchMedia(SMALL);
      m.addEventListener("change", changed);
      return () => m.removeEventListener("change", changed);
    },
    () => matchMedia(SMALL).matches
  );
}

/** Used with fingers: there are no keys to hint at. */
export const touchOnly = () => matchMedia("(hover: none) and (pointer: coarse)").matches;
