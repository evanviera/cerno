import type { PlayerState } from "../player/player";
import type { Tool } from "./DrawLayer";
import { hint } from "../lib/keymap.js";
import { PEN_COLORS, PEN_WIDTHS } from "../lib/prefs.js";

interface Props {
  state: PlayerState | null;
  isStill: boolean;
  tool: Tool;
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
  onUndo: () => void;
  canUndo: boolean;
  right?: React.ReactNode;
}

const TOOLS: { id: Exclude<Tool, null>; label: string; icon: string }[] = [
  { id: "pen", label: "Pen", icon: "M3 13 L11 5 L13 7 L5 15 L3 15 Z" },
  { id: "arrow", label: "Arrow", icon: "M3 13 L13 3 M7 3 L13 3 L13 9" },
  { id: "rect", label: "Box", icon: "M3 4 H13 V12 H3 Z" },
  { id: "ellipse", label: "Circle", icon: "M8 3 A5 5 0 1 0 8.01 3 Z" },
  { id: "text", label: "Text", icon: "M3 4 H13 M8 4 V13" },
  { id: "pointer", label: "Laser pointer", icon: "M8 8 m-2 0 a2 2 0 1 0 4 0 a2 2 0 1 0 -4 0" }
];

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

export function Transport({ state, isStill, tool, color, width, onPlay, onStep, onLoopToggle, onRate, onMute, onTool, onColor, onWidth, onUndo, canUndo, right }: Props) {
  const playing = !!state?.playing;
  const rate = state?.rate ?? 1;
  return (
    <div className="transport">
      {!isStill && (
        <div className="transport-group">
          <button className="icon-btn" title={`Back one frame (${hint("prevFrame")})`} onClick={() => onStep(-1)}>
            <Icon d="M10 4 L5 8 L10 12 M4 4 V12" />
          </button>
          <button className="icon-btn is-play" data-testid="play" title={`${playing ? "Pause" : "Play"} (Space)`} onClick={onPlay}>
            {playing ? <Icon d="M5 4 V12 M11 4 V12" /> : <Icon d="M5 3.5 L12.5 8 L5 12.5 Z" />}
          </button>
          <button className="icon-btn" title={`Ahead one frame (${hint("nextFrame")})`} onClick={() => onStep(1)}>
            <Icon d="M6 4 L11 8 L6 12 M12 4 V12" />
          </button>
          <button className={`icon-btn ${state?.looping ? "is-on" : ""}`} title={`Loop (${hint("toggleLoop")})`} onClick={onLoopToggle}>
            <Icon d="M4 6 H11 L9 4 M12 10 H5 L7 12" />
          </button>
          <select className="rate" value={String(Math.abs(rate))} title="Speed" onChange={(e) => onRate(Number(e.target.value) * (rate < 0 ? -1 : 1))}>
            {[0.25, 0.5, 1, 1.5, 2, 4].map((r) => (
              <option key={r} value={String(r)}>
                {r}×
              </option>
            ))}
          </select>
          <button className={`icon-btn ${state?.muted ? "is-on" : ""}`} title={`${state?.muted ? "Unmute" : "Mute"} (${hint("mute")})`} onClick={onMute}>
            {state?.muted ? <Icon d="M3 6 H6 L9 3 V13 L6 10 H3 Z M11 6 L14 10 M14 6 L11 10" /> : <Icon d="M3 6 H6 L9 3 V13 L6 10 H3 Z M11.5 5.5 Q13.5 8 11.5 10.5" />}
          </button>
        </div>
      )}
      <div className="transport-group tools" role="toolbar" aria-label="Drawing tools">
        {TOOLS.map((t) => (
          <button key={t.id} className={`icon-btn ${tool === t.id ? "is-active" : ""}`} data-testid={`tool-${t.id}`} title={t.id === "pen" ? `${t.label} (${hint("draw")})` : t.label} onClick={() => onTool(tool === t.id ? null : t.id)}>
            <Icon d={t.icon} />
          </button>
        ))}
        {tool && tool !== "pointer" && (
          <>
            <span className="swatches">
              {PEN_COLORS.map((c) => (
                <button key={c} className={`swatch ${c === color ? "is-on" : ""}`} style={{ background: c }} title="Color" onClick={() => onColor(c)} />
              ))}
            </span>
            <span className="widths">
              {PEN_WIDTHS.map((w) => (
                <button key={w} className={`icon-btn width-btn ${w === width ? "is-on" : ""}`} title="Thickness" onClick={() => onWidth(w)}>
                  <span style={{ height: Math.round(w * 500) }} />
                </button>
              ))}
            </span>
            <button className="icon-btn" title={`Undo stroke (${hint("undoStroke")})`} disabled={!canUndo} onClick={onUndo}>
              <Icon d="M5 6 H10 A3 3 0 0 1 10 12 H6 M5 6 L7 4 M5 6 L7 8" />
            </button>
          </>
        )}
      </div>
      <div className="transport-group is-right">{right}</div>
    </div>
  );
}
