import { useCallback, useEffect, useMemo, useState } from "react";
import type { Stroke } from "../types";
import type { Note } from "../lib/state";
import type { Tool } from "./DrawLayer";

// The drawing in progress: strokes not saved yet, for a new note or for one
// of your own notes whose drawing you're changing. Undo and redo cover every
// change (a stroke, an erase, a move, a new color). Shared by the app and the
// client viewer.

interface Sheet {
  strokes: Stroke[];
  past: Stroke[][];
  future: Stroke[][];
  /** The stroke picked with the move tool. */
  selected: number | null;
  /** The saved note being changed, or null for a new drawing. */
  note: Note | null;
}

const BLANK: Sheet = { strokes: [], past: [], future: [], selected: null, note: null };

export interface Drawing {
  strokes: Stroke[];
  selected: number | null;
  /** The saved note whose drawing this is, if one is being changed. */
  note: Note | null;
  tool: Tool;
  setTool: (t: Tool | ((was: Tool) => Tool)) => void;
  /** One undoable change. */
  change: (next: Stroke[], selected?: number | null) => void;
  add: (s: Stroke) => void;
  select: (i: number | null) => void;
  /** Change the picked stroke's look. False when none is picked. */
  restyle: (look: Partial<Pick<Stroke, "color" | "width">>) => boolean;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Take every stroke away (undo brings them back). */
  clear: () => void;
  /** Start changing a saved note's drawing. */
  edit: (n: Note) => void;
  /** Drop the drawing and its history: saved, cancelled, or another item. */
  reset: () => void;
  /** Esc: let go of the picked stroke, then put the tool away. False when there was nothing to do. */
  back: () => boolean;
}

export function useDrawing(): Drawing {
  const [tool, setToolState] = useState<Tool>(null);
  const [sheet, setSheet] = useState<Sheet>(BLANK);
  const { strokes, past, future, selected, note } = sheet;

  const setTool = useCallback((t: Tool | ((was: Tool) => Tool)) => {
    setToolState(t);
    setSheet((s) => (s.selected === null ? s : { ...s, selected: null }));
  }, []);
  const change = useCallback((next: Stroke[], sel: number | null = null) => setSheet((s) => ({ ...s, strokes: next, past: [...s.past, s.strokes].slice(-200), future: [], selected: sel })), []);
  const add = useCallback((x: Stroke) => setSheet((s) => ({ ...s, strokes: [...s.strokes, x], past: [...s.past, s.strokes].slice(-200), future: [], selected: null })), []);
  const select = useCallback((i: number | null) => setSheet((s) => (s.selected === i ? s : { ...s, selected: i })), []);
  const undo = useCallback(() => setSheet((s) => (s.past.length ? { ...s, strokes: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [s.strokes, ...s.future], selected: null } : s)), []);
  const redo = useCallback(() => setSheet((s) => (s.future.length ? { ...s, strokes: s.future[0], past: [...s.past, s.strokes], future: s.future.slice(1), selected: null } : s)), []);
  const clear = useCallback(() => setSheet((s) => (s.strokes.length ? { ...s, strokes: [], past: [...s.past, s.strokes], future: [], selected: null } : s)), []);
  const edit = useCallback((n: Note) => setSheet({ ...BLANK, strokes: n.drawing, note: n }), []);
  const reset = useCallback(() => setSheet(BLANK), []);

  const restyle = (look: Partial<Pick<Stroke, "color" | "width">>) => {
    if (selected === null || !strokes[selected]) return false;
    change(
      strokes.map((s, i) => (i === selected ? { ...s, ...look } : s)),
      selected
    );
    return true;
  };
  const back = () => {
    if (selected !== null) select(null);
    else if (tool) setTool(null);
    else return false;
    return true;
  };

  // Delete takes the picked stroke away. A key of this mode, not a command: it only means this while one is picked.
  useEffect(() => {
    if (selected === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select")) return;
      e.preventDefault();
      change(strokes.filter((_, i) => i !== selected));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, strokes, change]);

  const canUndo = past.length > 0;
  const canRedo = future.length > 0;
  return useMemo(
    () => ({ strokes, selected, note, tool, setTool, change, add, select, restyle, undo, redo, canUndo, canRedo, clear, edit, reset, back }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sheet, tool]
  );
}
