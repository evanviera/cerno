import { useCallback, useEffect, useRef, useState } from "react";
import type { Command } from "../lib/keymap";
import { FIT, step, zoomAt, type Zoom } from "../lib/zoom.js";

// How the frame is looked at, shared by the app and the client viewer:
// zoom and pan, the "Go to" box, full screen. Back to fit for each new item.

export interface ViewState {
  zoom: Zoom;
  setZoom: (z: Zoom) => void;
  jumping: boolean;
  setJumping: (open: boolean) => void;
  full: boolean;
  setFull: (on: boolean) => void;
  /** The window left (or entered) full screen by itself: follow it without asking the window again. */
  markFull: (on: boolean) => void;
  /** The fitted picture's size, for zoom keys (centered). */
  fitted: React.MutableRefObject<{ w: number; h: number; mediaW: number }>;
  /** Runs a view command; false if it isn't one (or doesn't apply now). */
  run: (c: Command) => boolean;
}

export function useView(itemKey: string | null, onFull?: (on: boolean) => void): ViewState {
  const [zoom, setZoom] = useState<Zoom>(FIT);
  const [jumping, setJumping] = useState(false);
  const [full, setFullState] = useState(false);
  const fitted = useRef({ w: 1, h: 1, mediaW: 1 });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    setZoom(FIT);
    setJumping(false);
  }, [itemKey]);

  const setFull = useCallback(
    (on: boolean) => {
      setFullState(on);
      onFull?.(on);
    },
    [onFull]
  );

  const run = (c: Command): boolean => {
    const z = zoomRef.current;
    const { w, h, mediaW } = fitted.current;
    switch (c) {
      case "zoomIn":
        setZoom(zoomAt(z, step(z.s, 1), 0, 0, w, h));
        return true;
      case "zoomOut":
        setZoom(zoomAt(z, step(z.s, -1), 0, 0, w, h));
        return true;
      case "zoomFit":
        setZoom(FIT);
        return true;
      case "zoomActual":
        setZoom(zoomAt(z, Math.max(1, mediaW / Math.max(1, w)), 0, 0, w, h));
        return true;
      case "jump":
        setJumping(true);
        return true;
      case "fullScreen":
        setFull(!full);
        return true;
      case "leave":
        if (!full) return false;
        setFull(false);
        return true;
      default:
        return false;
    }
  };

  return { zoom, setZoom, jumping, setJumping, full, setFull, markFull: setFullState, fitted, run };
}
