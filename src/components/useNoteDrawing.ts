import { useEffect, useRef } from "react";
import type { Stroke } from "../types";
import type { Note } from "../lib/state";
import type { Live } from "./useLive";
import { useDrawing, type Drawing } from "./useDrawing.js";

// Drawings and notes together: a new note takes the drawing in progress, and
// one of your own saved drawings can be picked up again and changed. Shared
// by the app and the client viewer, which save in their own ways.

export interface NoteDrawing extends Drawing {
  /** Go to a note's frame and change its drawing. */
  open: (n: Note) => void;
  /** The eraser or move tool landed on a note's drawing. False when it isn't yours to change. */
  pickUp: (noteId: string) => boolean;
  /** Save the changed drawing. A note left with no text and no drawing is deleted. */
  save: () => Promise<void>;
}

interface Options {
  itemId: string | null;
  notes: Note[];
  me: string;
  live: Pick<Live, "sheet" | "session">;
  goTo: (n: Note) => void;
  /** Saves; false when it didn't go through, so the drawing is kept. */
  edit: (n: Note, drawing: Stroke[]) => Promise<boolean>;
  remove: (n: Note) => Promise<boolean>;
  flash: (t: string) => void;
}

export function useNoteDrawing(o: Options): NoteDrawing {
  const drawing = useDrawing();
  const { strokes, note, reset, setTool } = drawing;
  const saving = useRef(false);

  // Another item: the drawing belonged to the last one.
  useEffect(() => {
    reset();
    setTool((t) => (t === "eraser" || t === "move" ? null : t));
  }, [o.itemId, reset, setTool]);

  // The note being changed was deleted on another computer.
  useEffect(() => {
    if (note && !o.notes.some((n) => n.id === note.id)) reset();
  }, [note, o.notes, reset]);

  // In a live session everyone sees the drawing before it's saved.
  const { sheet, session } = o.live;
  const shared = useRef(false);
  useEffect(() => {
    if (!session || (!strokes.length && !shared.current)) return;
    shared.current = strokes.length > 0;
    sheet(strokes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes, session]);

  const busy = () => {
    if (!strokes.length || note) return false;
    o.flash("Save or clear your new drawing first.");
    return true;
  };
  const open = (n: Note) => {
    if (busy()) return;
    o.goTo(n);
    drawing.edit(n);
    setTool("move");
  };
  const pickUp = (id: string) => {
    const n = o.notes.find((x) => x.id === id);
    if (!n) return false;
    if (n.by !== o.me) {
      o.flash(`Only ${n.name || "its author"} can change this drawing.`);
      return false;
    }
    if (busy()) return false;
    if (note && note.id !== id) {
      o.flash("Save the drawing you're changing first.");
      return false;
    }
    drawing.edit(n);
    return true;
  };
  const save = async () => {
    if (!note || saving.current) return;
    saving.current = true;
    try {
      const ok = !drawing.canUndo ? true : strokes.length || note.text ? await o.edit(note, strokes) : await o.remove(note);
      if (!ok) return;
      reset();
      setTool(null);
    } finally {
      saving.current = false;
    }
  };

  return { ...drawing, open, pickUp, save };
}
