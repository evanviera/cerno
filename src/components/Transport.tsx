import type { PlayerState } from "../player/player";
import type { Command } from "../lib/keymap";
import type { Drawing } from "./useDrawing";
import type { Tool } from "./DrawLayer";
import { withHint } from "../lib/keymap.js";
import { Menu } from "./TopBar.js";
import { PEN_COLORS, PEN_WIDTHS } from "../lib/prefs.js";

interface Props {
  state: PlayerState | null;
  isStill: boolean;
  drawing: Drawing;
  color: string;
  width: number;
  onPlay: () => void;
  onStep: (d: number) => void;
  onLoopToggle: () => void;
  onRate: (r: number) => void;
  onMute: () => void;
  onTool: (t: Tool) => void;
  onColor: (c: string) => void;
  onWidth: (w: number) => void;
  right?: React.ReactNode;
}

const TOOLS: { id: Exclude<Tool, null>; label: string; icon: string; key: Command }[] = [
  { id: "pen", label: "Pen", icon: "M3 13 L11 5 L13 7 L5 15 L3 15 Z", key: "draw" },
  { id: "arrow", label: "Arrow", icon: "M3 13 L13 3 M7 3 L13 3 L13 9", key: "arrowTool" },
  { id: "rect", label: "Box", icon: "M3 4 H13 V12 H3 Z", key: "boxTool" },
  { id: "ellipse", label: "Circle", icon: "M8 3 A5 5 0 1 0 8.01 3 Z", key: "circleTool" },
  { id: "text", label: "Text", icon: "M3 4 H13 M8 4 V13", key: "textTool" },
  { id: "eraser", label: "Eraser", icon: "M9 3 L13.5 7.5 L8 13 H5.5 L2.5 10 Z M6 6 L10.5 10.5", key: "eraser" },
  { id: "move", label: "Move or restyle a stroke", icon: "M4 2.5 L12.5 8 L8.5 9 L6.5 13 Z", key: "moveTool" },
  { id: "pointer", label: "Laser pointer", icon: "M8 8 m-2 0 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0", key: "laser" }
];

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

export function Transport({ state, isStill, drawing, color, width, onPlay, onStep, onLoopToggle, onRate, onMute, onTool, onColor, onWidth, right }: Props) {
  const { tool, selected, strokes } = drawing;
  // With a stroke picked, the swatches show and change its look.
  const look = (selected !== null && strokes[selected]) || { color, width };
  const ink = (
    <>
      <span className="swatches">
        {PEN_COLORS.map((c) => (
          <button key={c} className={`swatch ${c === look.color ? "is-on" : ""}`} style={{ background: c }} title="Color" onClick={() => (drawing.restyle({ color: c }), onColor(c))} />
        ))}
      </span>
      <span className="widths">
        {PEN_WIDTHS.map((w) => (
          <button key={w} className={`icon-btn width-btn ${w === look.width ? "is-on" : ""}`} title="Thickness" onClick={() => (drawing.restyle({ width: w }), onWidth(w))}>
            <span style={{ height: Math.round(w * 500) }} />
          </button>
        ))}
      </span>
    </>
  );
  const playing = !!state?.playing;
  const rate = state?.rate ?? 1;
  return (
    <div className="transport">
      <div className="transport-row">
        {!isStill && (
          <div className="transport-group">
            <button className="icon-btn" title={withHint("Back one frame", "prevFrame")} onClick={() => onStep(-1)}>
              <Icon d="M10 4 L5 8 L10 12 M4 4 V12" />
            </button>
            <button className="icon-btn is-play" data-testid="play" title={withHint(playing ? "Pause" : "Play", "play")} onClick={onPlay}>
              {playing ? <Icon d="M5 4 V12 M11 4 V12" /> : <Icon d="M5 3.5 L12.5 8 L5 12.5 Z" />}
            </button>
            <button className="icon-btn" title={withHint("Ahead one frame", "nextFrame")} onClick={() => onStep(1)}>
              <Icon d="M6 4 L11 8 L6 12 M12 4 V12" />
            </button>
            <button className={`icon-btn ${state?.looping ? "is-on" : ""}`} title={withHint("Loop", "toggleLoop")} onClick={onLoopToggle}>
              <Icon d="M4 6 H11 L9 4 M12 10 H5 L7 12" />
            </button>
            <select className="rate" value={String(Math.abs(rate))} title="Speed" onChange={(e) => onRate(Number(e.target.value) * (rate < 0 ? -1 : 1))}>
              {[0.25, 0.5, 1, 1.5, 2, 4].map((r) => (
                <option key={r} value={String(r)}>
                  {r}×
                </option>
              ))}
            </select>
            <button className={`icon-btn ${state?.muted ? "is-on" : ""}`} title={withHint(state?.muted ? "Unmute" : "Mute", "mute")} onClick={onMute}>
              {state?.muted ? <Icon d="M3 6 H6 L9 3 V13 L6 10 H3 Z M11 6 L14 10 M14 6 L11 10" /> : <Icon d="M3 6 H6 L9 3 V13 L6 10 H3 Z M11.5 5.5 Q13.5 8 11.5 10.5" />}
            </button>
          </div>
        )}
        <div className="transport-group tools" role="toolbar" aria-label="Drawing tools">
          {TOOLS.map((t) => (
            <button key={t.id} className={`icon-btn ${tool === t.id ? "is-active" : ""}`} data-testid={`tool-${t.id}`} title={withHint(t.label, t.key)} onClick={() => onTool(tool === t.id ? null : t.id)}>
              <Icon d={t.icon} />
            </button>
          ))}
          {tool && tool !== "pointer" && (
            <>
              {tool !== "eraser" && (
                <>
                  <span className="ink">{ink}</span>
                  <Menu testId="ink-menu" className="menu-up ink-menu" label={<span className="swatch" style={{ background: look.color }} title="Color and thickness" />}>
                    {() => <div className="ink">{ink}</div>}
                  </Menu>
                </>
              )}
              <button className="icon-btn" data-testid="undo" title={withHint("Undo", "undoStroke")} disabled={!drawing.canUndo} onClick={drawing.undo}>
                <Icon d="M5 6 H10 A3 3 0 0 1 10 12 H6 M5 6 L7 4 M5 6 L7 8" />
              </button>
              <button className="icon-btn" data-testid="redo" title={withHint("Redo", "redoStroke")} disabled={!drawing.canRedo} onClick={drawing.redo}>
                <Icon d="M11 6 H6 A3 3 0 0 0 6 12 H10 M11 6 L9 4 M11 6 L9 8" />
              </button>
            </>
          )}
        </div>
        <div className="transport-group is-right">{right}</div>
      </div>
    </div>
  );
}
