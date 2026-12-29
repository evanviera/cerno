import { useEffect, useState } from "react";

/**
 * The frame a new note goes on: the one on screen when you started writing or
 * drawing it, however far the playhead goes meanwhile. Null until you start.
 * `hold` pauses and says which frame that is.
 */
export function useHeldFrame(item: string | null, strokes: number, text: string, hold: () => number) {
  const [held, setHeld] = useState<number | null>(null);
  const writing = !!text.trim() || strokes > 0;
  // Another item: its own frames.
  useEffect(() => setHeld(null), [item]);
  useEffect(() => {
    if (strokes > 0) setHeld((h) => h ?? hold());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes > 0]);
  useEffect(() => {
    if (!writing) setHeld(null);
  }, [writing]);
  return {
    held,
    /** Called with what's typed. */
    typed: (next: string) => {
      if (next.trim() && held === null) setHeld(hold());
    },
    /** Put the note on the frame on screen instead. */
    move: () => setHeld(hold())
  };
}
