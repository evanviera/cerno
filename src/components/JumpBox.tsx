import { useState } from "react";
import type { MediaMeta } from "../types";
import { parseJump } from "../lib/jump.js";

// Go to a frame or timecode (G, or click the frame number): "1042", "+24",
// "-12", "01:00:10:05", "12s".

export function JumpBox({ meta, frame, onGo, onClose }: { meta: MediaMeta; frame: number; onGo: (frame: number) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const go = () => {
    const f = parseJump(text, frame, meta.frames, meta.fps, meta.timecode);
    if (f === null) {
      setBad(true);
      return;
    }
    onGo(f);
    onClose();
  };
  return (
    <div className="jump-box" data-testid="jump-box">
      <input
        autoFocus
        className={bad ? "is-bad" : ""}
        value={text}
        placeholder="Frame, timecode, +24, -12, 3s"
        aria-label="Go to a frame or timecode"
        data-testid="jump-input"
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") go();
          if (e.key === "Escape") onClose();
        }}
        onBlur={onClose}
      />
      <span className="jump-hint">{bad ? "Type a frame number or a timecode" : "Enter to go · Esc to cancel"}</span>
    </div>
  );
}
